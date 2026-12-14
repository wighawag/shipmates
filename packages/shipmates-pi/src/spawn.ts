import {execFile, spawn as startProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Static, never `await import(...)`: pi loads an extension with jiti, whose
// aliases resolve pi's own packages only in modules it transforms, and a built
// module that names this package only in a dynamic import() is loaded natively
// (measured), so Node looks for it beside the extension, where an install (a
// nix store path) has no peer dependency: "Cannot find package".
import {resolveCliModel, SessionManager} from '@earendil-works/pi-coding-agent';
import {
	currentHost,
	defaultStateDir,
	ShipmatesError,
	type Shipmates,
	type Ownership,
	type Presence,
	type SpawnRun,
	type SpawnVia,
} from 'shipmates';

/**
 * The environment variable that tells a terminal child which spawn it is (D28).
 * The child binds itself to the spawn at its own `session_start`, so its first
 * prompt can be queued before `before_agent_start` and no session path has to
 * be guessed. It can only bind a spawn that is not bound yet, to a session
 * nobody owns, and binding only ever yields an `agent` message, so it cannot
 * produce human input. A process that learns an unbound spawn id can bind an
 * unowned session to that spawn's owner, which then owns and may stop it:
 * within ADR 0003's model (it takes running pi with a forged environment).
 */
export const SPAWN_ENV = 'SHIPMATES_SPAWN';

/**
 * How long session_spawn waits for a terminal child to bind itself. Measured:
 * a headless `pi -p` child on the test machine binds 0.20 to 0.25 s after it is
 * started (packages/shipmates-pi/test/flows.test.ts logs it); a real pi with
 * user packages loads more, so 30 s leaves room without hanging a turn.
 */
const BIND_TIMEOUT_MS = 30_000;

/** `appendSystemPrompt` bound: standing rules, not a plan (the first prompt holds that). */
export const MAX_APPEND_SYSTEM_PROMPT_BYTES = 32 * 1024;

/** A headless wake is leased this long: a child that never comes up is retried after it. */
export const WAKE_LEASE_MS = 60_000;

/**
 * Once a woken child is up, the next wake waits at least this long after its
 * start, unless it exits having read everything (D29). Without it a child that
 * exits without reading its messages (a crash, a failing model) is restarted
 * in a tight loop: the first version of this code did that in a test, until
 * the test timed out.
 */
export const WAKE_GAP_MS = 5_000;

export interface SpawnParams {
	folder?: string;
	prompt: string;
	role?: string;
	fork?: {sessionFile: string; entryId?: string};
	worktree?: {repo?: string; branch: string};
	/** What `pi --model` takes: `provider/id` or a pattern, optionally `:<thinking>`. */
	model?: string;
	/** A pi thinking level; wins over a `:<thinking>` suffix on `model`. */
	thinking?: string;
	/** pi's `--tools`; the reach tools are added (REACH_TOOLS). */
	tools?: string[];
	/** pi's `--exclude-tools`; refused if it would disable a reach tool. */
	excludeTools?: string[];
	/** pi's `--append-system-prompt`. */
	appendSystemPrompt?: string;
}

/** Turns what the caller typed into an exact model, or throws a ShipmatesError. */
export type ResolveModel = (text: string) => {
	model: {provider: string; id: string};
	thinking?: string;
	warning?: string;
};

/** The part of pi's ModelRegistry (`ctx.modelRegistry`) a resolver reads. */
export interface ModelCatalog {
	getAll(): {provider: string; id: string}[];
	hasConfiguredAuth(model: {provider: string; id: string}): boolean;
}

/**
 * Resolve a model the way `pi --model` does (pi's own resolveCliModel: exact
 * `provider/id`, else a fuzzy pattern, a `:<thinking>` suffix, authenticated
 * providers breaking ties), against the spawner's registry. Done in the
 * spawner, not left to the child, so an unknown or ambiguous name is refused at
 * once instead of a child that exits before it binds (a 30 s wait, then a log
 * to read), and a host gets an exact `provider/id` it need not resolve itself.
 */
export async function modelResolver(
	catalog: ModelCatalog,
): Promise<ResolveModel> {
	// resolveCliModel reads a ModelRuntime; these are the two members it uses.
	const modelRuntime = {
		getModels: () => catalog.getAll(),
		hasConfiguredAuth: (provider: string) =>
			catalog
				.getAll()
				.some((m) => m.provider === provider && catalog.hasConfiguredAuth(m)),
	};
	return (text) => {
		const r = resolveCliModel({
			cliModel: text,
			modelRuntime: modelRuntime as never,
		});
		if (!r.model)
			throw new ShipmatesError(
				r.error ?? `model ${text} not found`,
				'bad-model',
			);
		return {
			model: {provider: r.model.provider, id: r.model.id},
			thinking: r.thinkingLevel,
			warning: r.warning,
		};
	};
}

/** pi's thinking levels (pi 1.4's VALID_THINKING_LEVELS, which it does not export). */
export const THINKING_LEVELS = [
	'off',
	'minimal',
	'low',
	'medium',
	'high',
	'xhigh',
	'max',
];

/**
 * The shipmates tools a child needs to be reached and to report: always added
 * to a `tools` list, and never excluded (D44). An orchestrator that lists a
 * read-only lane's tools does not mean to cut it off from its owner. Not here:
 * session_spawn and session_stop, which act on other sessions, so a lane can be
 * kept from spawning. The names must match tools.ts (a test checks it).
 */
export const REACH_TOOLS = [
	'session_register',
	'session_list',
	'session_read',
	'session_tell',
	'session_ask',
	'session_answer',
	'session_wait',
	'session_supersede',
	'session_withdraw',
	'human_ask',
	'human_withdraw',
	'human_answers',
];

/** A pi tool pattern: a name, with `*` matching anything. */
function globMatch(pattern: string, name: string): boolean {
	const re = pattern
		.split('*')
		.map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
		.join('.*');
	return new RegExp(`^${re}$`).test(name);
}

const isModifier = (entry: string) =>
	entry.startsWith('+') || entry.startsWith('-');

/**
 * Check what the caller asked for and turn it into a SpawnRun (D44), throwing a
 * ShipmatesError for what pi would refuse or what would cut the child off.
 */
export function checkRun(
	params: SpawnParams,
	resolveModel?: ResolveModel,
): {run?: SpawnRun; notes: string[]} {
	const run: SpawnRun = {};
	const notes: string[] = [];
	if (params.model?.trim()) {
		if (!resolveModel)
			throw new ShipmatesError(
				'this session cannot resolve models; spawn without one',
				'bad-model',
			);
		const r = resolveModel(params.model.trim());
		run.model = r.model;
		if (r.thinking) run.thinking = r.thinking;
		if (r.warning) notes.push(r.warning);
	}
	if (params.thinking) {
		if (!THINKING_LEVELS.includes(params.thinking))
			throw new ShipmatesError(
				`thinking must be one of ${THINKING_LEVELS.join(', ')}`,
				'bad-run',
			);
		run.thinking = params.thinking;
	}
	// pi splits each flag value on commas, so "-bash,read" is two entries.
	const entries = (list?: string[]) =>
		(list ?? [])
			.flatMap((t) => t.split(','))
			.map((t) => t.trim())
			.filter(Boolean);
	const tools = entries(params.tools);
	if (tools.length) {
		const modifiers = tools.filter(isModifier);
		if (modifiers.length && modifiers.length < tools.length)
			throw new ShipmatesError(
				'tools: names cannot be mixed with +name or -name entries',
				'bad-run',
			);
		if (modifiers.length) {
			const pattern = modifiers.find((m) => m.includes('*'));
			if (pattern)
				throw new ShipmatesError(
					`tools: +name and -name entries take exact tool names, not patterns: ${pattern}`,
					'bad-run',
				);
			// Changes to pi's defaults: refuse removing a reach tool, add them all.
			const cut = modifiers.find(
				(m) => m.startsWith('-') && REACH_TOOLS.includes(m.slice(1)),
			);
			if (cut)
				throw new ShipmatesError(
					`tools: ${cut} would cut the child off from its owner`,
					'bad-run',
				);
			run.tools = [
				...tools,
				...REACH_TOOLS.filter((n) => !tools.includes(`+${n}`)).map(
					(n) => `+${n}`,
				),
			];
		} else {
			const added = REACH_TOOLS.filter(
				(n) => !tools.some((t) => globMatch(t, n)),
			);
			run.tools = [...tools, ...added];
			if (added.length)
				notes.push(
					'the shipmates tools it needs to report were added to tools',
				);
		}
	}
	const exclude = entries(params.excludeTools);
	if (exclude.length) {
		for (const pattern of exclude) {
			const hit = REACH_TOOLS.find((n) => globMatch(pattern, n));
			if (hit)
				throw new ShipmatesError(
					`excludeTools: ${pattern} would disable ${hit}, which the child needs to reach its owner; name the tools to exclude (e.g. session_spawn)`,
					'bad-run',
				);
		}
		run.excludeTools = exclude;
	}
	const append = params.appendSystemPrompt?.trim();
	if (append) {
		// It is one argument on a command line, which Linux caps at 128 KB
		// (MAX_ARG_STRLEN); 32 KB leaves room and is plenty for standing rules.
		if (Buffer.byteLength(append) > MAX_APPEND_SYSTEM_PROMPT_BYTES)
			throw new ShipmatesError(
				'appendSystemPrompt is over 32 KB; point at a file in git instead',
				'bad-run',
			);
		run.appendSystemPrompt = append;
	}
	return {run: Object.keys(run).length ? run : undefined, notes};
}

/**
 * The pi arguments for a run, placed after the command so they override its
 * own `--model`, `--thinking`, `--tools` and `--exclude-tools` (pi keeps the
 * last); an `--append-system-prompt` adds to the command's own instead.
 */
export function runArgs(run?: SpawnRun): string[] {
	if (!run) return [];
	return [
		...(run.model ? ['--model', `${run.model.provider}/${run.model.id}`] : []),
		...(run.thinking ? ['--thinking', run.thinking] : []),
		...(run.tools ? ['--tools', run.tools.join(',')] : []),
		...(run.excludeTools
			? ['--exclude-tools', run.excludeTools.join(',')]
			: []),
		...(run.appendSystemPrompt
			? ['--append-system-prompt', run.appendSystemPrompt]
			: []),
	];
}

export interface SpawnOutcome {
	ownership: Ownership;
	presence: Presence | null;
	note: string | null;
}

export interface ProcessPlan {
	kind: 'zellij' | 'headless';
	command: string;
	args: string[];
	cwd: string;
	env: Record<string, string>;
}

/**
 * The pi a terminal child runs: `SHIPMATES_SPAWN_COMMAND`, a JSON array such as
 * `["pi","--model","sonnet"]`, else `pi`. shipmates appends the session and
 * prompt arguments. The tests use it to give children the scripted model.
 */
export function piCommand(env: NodeJS.ProcessEnv): string[] {
	const raw = env.SHIPMATES_SPAWN_COMMAND;
	if (!raw) return ['pi'];
	let cmd: unknown;
	try {
		cmd = JSON.parse(raw);
	} catch {}
	if (
		!Array.isArray(cmd) ||
		!cmd.length ||
		!cmd.every((x) => typeof x === 'string')
	)
		throw new ShipmatesError(
			'SHIPMATES_SPAWN_COMMAND must be a JSON array of strings, e.g. ["pi"]',
			'bad-command',
		);
	return cmd as string[];
}

const kickoff = (ownerLabel: string) =>
	`[shipmates] ${ownerLabel} started this session and owns it; its instructions follow as a shipmates message (origin agent). This text is not from the human.`;

const wakeKickoff = () =>
	'[shipmates] New shipmates messages woke this session; they follow. This text is not from the human.';

/**
 * The terminal default (D19, D28): a zellij pane when $ZELLIJ is set, else a
 * detached headless `pi -p`. A pane runs an interactive pi with NO prompt (an
 * interactive prompt would be recorded as the human's words); shipmates wakes it
 * with the owner's message once it is up. `pi -p` needs a prompt, so it gets a
 * fixed kickoff line that says it is not the human, and the owner's message
 * joins that run at `before_agent_start`.
 */
export function planTerminalSpawn(input: {
	env: NodeJS.ProcessEnv;
	folder: string;
	spawnId: string;
	sessionId: string;
	ownerLabel: string;
	title: string;
	fork?: {sessionFile: string};
	/** A fork at an entry, already written by forkAt: start from this file. */
	forkFile?: string;
	run?: SpawnRun;
}): ProcessPlan {
	const pi = [...piCommand(input.env), ...runArgs(input.run)];
	const session = input.forkFile
		? ['--session', input.forkFile]
		: input.fork
			? ['--fork', input.fork.sessionFile, '--session-id', input.sessionId]
			: ['--session-id', input.sessionId];
	if (input.env.ZELLIJ)
		return {
			kind: 'zellij',
			command: 'zellij',
			args: [
				'run',
				'--name',
				input.title,
				'--cwd',
				input.folder,
				'--',
				'env',
				`${SPAWN_ENV}=${input.spawnId}`,
				...pi,
				...session,
			],
			cwd: input.folder,
			env: {},
		};
	return {
		kind: 'headless',
		command: pi[0],
		args: [...pi.slice(1), ...session, '-p', kickoff(input.ownerLabel)],
		cwd: input.folder,
		env: {[SPAWN_ENV]: input.spawnId},
	};
}

/** D29: wake a headless child that is not running: `pi --session <path> -p`. */
export function planWake(input: {
	env: NodeJS.ProcessEnv;
	sessionFile: string;
	folder: string;
	/**
	 * How the child was spawned to run (D44), passed again: pi keeps neither a
	 * tools allowlist, nor exclusions, nor an appended prompt in the session,
	 * and although it restores the model, a `--model` in SHIPMATES_SPAWN_COMMAND
	 * would win over that.
	 */
	run?: SpawnRun;
}): ProcessPlan {
	const pi = [...piCommand(input.env), ...runArgs(input.run)];
	return {
		kind: 'headless',
		command: pi[0],
		args: [...pi.slice(1), '--session', input.sessionFile, '-p', wakeKickoff()],
		cwd: input.folder,
		env: {},
	};
}

/**
 * Start a plan in its own process group (detached, unref'd), so the spawner's
 * exit or Ctrl-C never takes it down and it can be killed as a group. A
 * headless child's output goes to `<state dir>/spawn-logs/<id>.log`.
 */
export function startDetached(
	plan: ProcessPlan,
	logName: string,
): Promise<number> {
	const env: NodeJS.ProcessEnv = {...process.env, ...plan.env};
	// The spawner's own role and spawn must not pass to the child.
	delete env.SHIPMATES_ROLE;
	if (!plan.env[SPAWN_ENV]) delete env[SPAWN_ENV];
	let out: number | 'ignore' = 'ignore';
	if (plan.kind === 'headless') {
		const dir = path.join(defaultStateDir(), 'spawn-logs');
		fs.mkdirSync(dir, {recursive: true});
		out = fs.openSync(path.join(dir, `${logName}.log`), 'a');
	}
	return new Promise((resolve, reject) => {
		const child = startProcess(plan.command, plan.args, {
			cwd: plan.cwd,
			env,
			detached: true,
			stdio: ['ignore', out, out],
		});
		if (typeof out === 'number') fs.closeSync(out);
		child.once('error', (e) =>
			reject(
				new ShipmatesError(
					`could not start ${plan.command}: ${e.message}`,
					'spawn-failed',
				),
			),
		);
		child.once('spawn', () => {
			child.unref();
			resolve(child.pid!);
		});
	});
}

function git(cwd: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) =>
		execFile(
			'git',
			['-C', cwd, ...args],
			{timeout: 30_000, encoding: 'utf8'},
			(err, stdout, stderr) =>
				err
					? reject(
							new ShipmatesError(
								`git ${args.join(' ')}: ${(stderr || err.message).trim()}`,
								'git',
							),
						)
					: resolve(stdout),
		),
	);
}

/**
 * D32: a worktree lives at `~/dev/worktrees/<repo>/<branch>` (never beside the
 * repo; `SHIPMATES_WORKTREES_DIR` overrides the root), made with
 * `git worktree add <path> <branch>`. A branch that exists neither locally nor
 * as a remote branch git can track is created from HEAD (`-b`). An existing
 * worktree of that branch is reused.
 */
export async function ensureWorktree(
	repo: string,
	branch: string,
	env: NodeJS.ProcessEnv,
): Promise<string> {
	await git(repo, ['check-ref-format', '--branch', branch]);
	const top = (await git(repo, ['rev-parse', '--show-toplevel'])).trim();
	const root =
		env.SHIPMATES_WORKTREES_DIR || path.join(os.homedir(), 'dev', 'worktrees');
	const dest = path.join(root, path.basename(top), branch);
	if (fs.existsSync(dest)) {
		const head = (
			await git(dest, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')
		).trim();
		if (head !== branch)
			throw new ShipmatesError(
				`${dest} exists but is not a worktree of ${branch}`,
				'worktree',
			);
		return dest;
	}
	fs.mkdirSync(path.dirname(dest), {recursive: true});
	try {
		await git(top, ['worktree', 'add', dest, branch]);
	} catch (e) {
		const local = await git(top, [
			'show-ref',
			'--verify',
			`refs/heads/${branch}`,
		]).then(
			() => true,
			() => false,
		);
		if (local) throw e;
		await git(top, ['worktree', 'add', '-b', branch, dest]);
	}
	return dest;
}

/**
 * D34: a fork at an entry. pi's `--fork` copies a whole transcript, so the
 * branch up to `entryId` is written with pi's own SessionManager (a new header
 * whose parentSession is the source, cwd the new folder) and the child starts
 * on that file.
 */
export async function forkAt(
	source: string,
	entryId: string,
	folder: string,
): Promise<{file: string; sessionId: string}> {
	const dir = SessionManager.create(folder).getSessionDir();
	const sm = SessionManager.open(source, dir, folder);
	if (!sm.getEntry(entryId))
		throw new ShipmatesError(`no entry ${entryId} in ${source}`, 'not-found');
	const file = sm.createBranchedSession(entryId)!;
	return {file, sessionId: sm.getSessionId()};
}

const firstLine = (s: string) => s.trim().split('\n')[0].trim();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(
	read: () => T | null | undefined,
	ms: number,
	signal?: AbortSignal,
): Promise<T | null> {
	const end = Date.now() + ms;
	for (;;) {
		const v = read();
		if (v) return v;
		if (Date.now() > end || signal?.aborted) return null;
		await sleep(50);
	}
}

/**
 * session_spawn (D23, D28): record the spawn, make the worktree, then ask the
 * registered host, else start the terminal default, and return once the new
 * session exists and is bound to its owner. The first prompt is never sent as
 * user input: binding queues it as a `spawn` message from the owner.
 */
export async function spawnSession(
	k: Shipmates,
	owner: string,
	params: SpawnParams,
	opts: {
		cwd: string;
		env: NodeJS.ProcessEnv;
		signal?: AbortSignal;
		resolveModel?: ResolveModel;
	},
): Promise<SpawnOutcome> {
	if (!params.prompt?.trim())
		throw new ShipmatesError('a spawn needs a prompt', 'empty');
	const {run, notes} = checkRun(params, opts.resolveModel);
	// With `--provider` in the command, pi searches only that provider for the
	// run's `--model` and falls back to a custom id there: the wrong model, with
	// only a warning in the child's log.
	if (
		run?.model &&
		!currentHost()?.spawn &&
		piCommand(opts.env).includes('--provider')
	)
		throw new ShipmatesError(
			'SHIPMATES_SPAWN_COMMAND has --provider, which would override the model asked for; use --model provider/id there instead',
			'bad-model',
		);
	const withWarning = (note: string | null) =>
		[note, ...notes].filter(Boolean).join('; ') || null;
	let folder = path.resolve(opts.cwd, params.folder ?? '.');
	let worktree: {repo: string; branch: string; path: string} | undefined;
	if (params.worktree) {
		const repo = path.resolve(opts.cwd, params.worktree.repo ?? folder);
		const wt = await ensureWorktree(repo, params.worktree.branch, opts.env);
		worktree = {repo, branch: params.worktree.branch, path: wt};
		folder = wt;
	}
	if (!fs.statSync(folder, {throwIfNoEntry: false})?.isDirectory())
		throw new ShipmatesError(`no folder ${folder}`, 'not-found');
	const fork = params.fork
		? {
				sessionFile: path.resolve(opts.cwd, params.fork.sessionFile),
				entryId: params.fork.entryId,
			}
		: undefined;
	if (fork && !fs.existsSync(fork.sessionFile))
		throw new ShipmatesError(`no transcript ${fork.sessionFile}`, 'not-found');
	const title = (params.role || firstLine(params.prompt)).slice(0, 80);
	const host = currentHost();
	const base = {
		owner,
		folder,
		prompt: params.prompt,
		role: params.role ?? null,
	};

	if (host?.spawn) {
		const sp = k.beginSpawn({
			...base,
			via: 'host',
			detail: {fork, worktree, run},
		});
		const res = await host.spawn({
			spawnId: sp.id,
			owner,
			folder,
			title,
			role: params.role,
			fork,
			worktree,
			run,
		});
		k.bindSpawn(sp.id, res.sessionFile);
		// The host's session may already be up; claim its role for it. It
		// re-claims it from the ownership record on every later start.
		let note: string | null = null;
		if (params.role) {
			const r = k.claimRole(res.sessionFile, params.role);
			if (!r.ok) note = `role ${params.role} is held by ${r.holder}; not taken`;
		}
		const presence = await until(
			() => {
				const p = k.presence(res.sessionFile);
				return p?.live ? p : null;
			},
			5_000,
			opts.signal,
		);
		return {
			ownership: k.ownership(res.sessionFile)!,
			presence,
			note: withWarning(note),
		};
	}

	let sessionId: string = randomUUID();
	let forkFile: string | undefined;
	if (fork?.entryId) {
		const f = await forkAt(fork.sessionFile, fork.entryId, folder);
		forkFile = f.file;
		sessionId = f.sessionId;
	}
	const via: SpawnVia = opts.env.ZELLIJ ? 'zellij' : 'headless';
	const sp = k.beginSpawn({
		...base,
		via,
		detail: {sessionId, fork, worktree, run},
	});
	const plan = planTerminalSpawn({
		env: opts.env,
		folder,
		spawnId: sp.id,
		sessionId,
		ownerLabel: k.labelOf(owner),
		title,
		fork,
		forkFile,
		run,
	});
	const started = Date.now();
	const pid = await startDetached(plan, sp.id);
	const bound = await until(
		() => k.spawnRecord(sp.id)?.session,
		BIND_TIMEOUT_MS,
		opts.signal,
	);
	if (!bound)
		return {
			ownership: k.spawnRecord(sp.id)!,
			presence: null,
			note: withWarning(
				`started (${plan.kind}, pid ${pid}) but it did not come up within ${BIND_TIMEOUT_MS / 1000} s; it binds itself when its pi starts. Check ${path.join(defaultStateDir(), 'spawn-logs', sp.id + '.log')}.`,
			),
		};
	const presence = k.presence(bound);
	return {
		ownership: k.ownership(bound)!,
		presence: presence?.live ? presence : null,
		note: withWarning(
			`${plan.kind}, pid ${pid}, up in ${Date.now() - started} ms`,
		),
	};
}
