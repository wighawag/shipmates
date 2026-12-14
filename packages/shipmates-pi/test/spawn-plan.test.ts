import {describe, expect, it} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
	checkRun,
	modelResolver,
	piCommand,
	REACH_TOOLS,
	spawnSession,
	planTerminalSpawn,
	planWake,
	MAX_APPEND_SYSTEM_PROMPT_BYTES,
} from '../src/spawn.js';

const base = {
	folder: '/r/lane',
	spawnId: 'sp_1',
	sessionId: 'sid-1',
	ownerLabel: 'orchestrator:t',
	title: 't/lane',
};

describe('the terminal spawn plan (D19, D28)', () => {
	it('is a detached headless pi -p with the session id up front, bound through SHIPMATES_SPAWN', () => {
		const plan = planTerminalSpawn({...base, env: {}});
		expect(plan).toMatchObject({
			kind: 'headless',
			command: 'pi',
			cwd: '/r/lane',
			env: {SHIPMATES_SPAWN: 'sp_1'},
		});
		expect(plan.args.slice(0, 3)).toEqual(['--session-id', 'sid-1', '-p']);
		expect(plan.args[3]).toContain('not from the human');
		expect(plan.args[3]).toContain('orchestrator:t');
	});

	it('is a zellij pane running an interactive pi with NO prompt when $ZELLIJ is set', () => {
		const plan = planTerminalSpawn({...base, env: {ZELLIJ: '0'}});
		expect(plan.command).toBe('zellij');
		expect(plan.args).toEqual([
			'run',
			'--name',
			't/lane',
			'--cwd',
			'/r/lane',
			'--',
			'env',
			'SHIPMATES_SPAWN=sp_1',
			'pi',
			'--session-id',
			'sid-1',
		]);
		expect(plan.args).not.toContain('-p');
	});

	it('forks with --fork, or starts on a file written up to an entry', () => {
		expect(
			planTerminalSpawn({
				...base,
				env: {},
				fork: {sessionFile: '/s/a.jsonl'},
			}).args.slice(0, 4),
		).toEqual(['--fork', '/s/a.jsonl', '--session-id', 'sid-1']);
		expect(
			planTerminalSpawn({
				...base,
				env: {},
				fork: {sessionFile: '/s/a.jsonl'},
				forkFile: '/s/b.jsonl',
			}).args.slice(0, 2),
		).toEqual(['--session', '/s/b.jsonl']);
	});

	it('wakes with pi --session <path> -p', () => {
		const plan = planWake({
			env: {SHIPMATES_SPAWN_COMMAND: '["pi","--model","x"]'},
			sessionFile: '/s/c.jsonl',
			folder: '/r',
		});
		expect([plan.command, ...plan.args.slice(0, 5)]).toEqual([
			'pi',
			'--model',
			'x',
			'--session',
			'/s/c.jsonl',
			'-p',
		]);
		expect(plan.env).toEqual({});
	});

	it('passes the run after the command, so it overrides the command own --model, on spawn and on wake', () => {
		const env = {SHIPMATES_SPAWN_COMMAND: '["pi","--model","x"]'};
		const run = {
			model: {provider: 'p', id: 'm'},
			thinking: 'high',
			tools: ['read', 'session_tell'],
			excludeTools: ['bash'],
			appendSystemPrompt: 'never push',
		};
		const runArgv = [
			'--model',
			'p/m',
			'--thinking',
			'high',
			'--tools',
			'read,session_tell',
			'--exclude-tools',
			'bash',
			'--append-system-prompt',
			'never push',
		];
		const spawn = planTerminalSpawn({...base, env, run});
		expect([spawn.command, ...spawn.args.slice(0, 14)]).toEqual([
			'pi',
			'--model',
			'x',
			...runArgv,
			'--session-id',
			'sid-1',
		]);
		const pane = planTerminalSpawn({
			...base,
			env: {ZELLIJ: '0'},
			run: {model: {provider: 'p', id: 'm'}},
		});
		expect(pane.args.slice(8, 11)).toEqual(['pi', '--model', 'p/m']);
		// pi keeps neither a tools allowlist, nor exclusions, nor an appended prompt in the session: a wake passes them again.
		const wake = planWake({env, sessionFile: '/s/c.jsonl', folder: '/r', run});
		expect(wake.args.slice(2, 14)).toEqual([
			...runArgv,
			'--session',
			'/s/c.jsonl',
		]);
	});

	it('checks the run: thinking levels, and never cuts a child off from its owner (D44)', () => {
		expect(checkRun({prompt: 'x'})).toEqual({run: undefined, notes: []});
		expect(checkRun({prompt: 'x', thinking: 'low'}).run).toEqual({
			thinking: 'low',
		});
		expect(() => checkRun({prompt: 'x', thinking: 'huge'})).toThrow(
			/thinking must be one of/,
		);
		// An explicit thinking wins over the model suffix.
		const resolve = () => ({
			model: {provider: 'p', id: 'm'},
			thinking: 'high',
		});
		expect(
			checkRun({prompt: 'x', model: 'm:high', thinking: 'off'}, resolve).run,
		).toEqual({model: {provider: 'p', id: 'm'}, thinking: 'off'});
		expect(() => checkRun({prompt: 'x', model: 'm'})).toThrow(
			/cannot resolve models/,
		);

		// An allowlist gets the reach tools; a pattern that already covers one is enough.
		const ro = checkRun({prompt: 'x', tools: ['read', 'grep', 'human_*']});
		expect(ro.run!.tools).toEqual([
			'read',
			'grep',
			'human_*',
			...REACH_TOOLS.filter((n) => !n.startsWith('human_')),
		]);
		expect(ro.run!.tools).not.toContain('session_spawn');
		expect(ro.notes.join()).toContain('were added');
		// Changes to the defaults get +name for each.
		expect(checkRun({prompt: 'x', tools: ['-bash']}).run!.tools).toEqual([
			'-bash',
			...REACH_TOOLS.map((n) => `+${n}`),
		]);
		expect(() => checkRun({prompt: 'x', tools: ['-session_tell']})).toThrow(
			/cut the child off/,
		);
		expect(() => checkRun({prompt: 'x', tools: ['read', '-bash']})).toThrow(
			/cannot be mixed/,
		);
		// pi splits on commas, so this is a mix too.
		expect(() => checkRun({prompt: 'x', tools: ['-bash,read']})).toThrow(
			/cannot be mixed/,
		);
		// pi refuses patterns in +/- entries at startup, after the child would bind.
		expect(() => checkRun({prompt: 'x', tools: ['-mcp__*']})).toThrow(
			/not patterns/,
		);

		expect(
			checkRun({prompt: 'x', excludeTools: ['bash', 'session_spawn']}).run,
		).toEqual({excludeTools: ['bash', 'session_spawn']});
		expect(() => checkRun({prompt: 'x', excludeTools: ['session_*']})).toThrow(
			/session_\* would disable session_register/,
		);

		expect(
			checkRun({prompt: 'x', appendSystemPrompt: ' never push '}).run,
		).toEqual({appendSystemPrompt: 'never push'});
		expect(() =>
			checkRun({
				prompt: 'x',
				appendSystemPrompt: 'a'.repeat(MAX_APPEND_SYSTEM_PROMPT_BYTES + 1),
			}),
		).toThrow(/32 KB/);
		expect(
			checkRun({
				prompt: 'x',
				appendSystemPrompt: 'a'.repeat(MAX_APPEND_SYSTEM_PROMPT_BYTES),
			}).run,
		).toEqual({appendSystemPrompt: 'a'.repeat(MAX_APPEND_SYSTEM_PROMPT_BYTES)});
	});

	it('refuses a model a --provider in SHIPMATES_SPAWN_COMMAND would override, before recording anything', async () => {
		await expect(
			spawnSession(
				{} as never,
				'owner',
				{prompt: 'x', model: 'm'},
				{
					cwd: '/',
					env: {SHIPMATES_SPAWN_COMMAND: '["pi","--provider","a"]'},
					resolveModel: () => ({model: {provider: 'p', id: 'm'}}),
				},
			),
		).rejects.toThrow(/--provider/);
	});

	it('every reach tool is a real shipmates tool', () => {
		const src = fs.readFileSync(
			path.resolve(import.meta.dirname, '../src/tools.ts'),
			'utf8',
		);
		for (const name of REACH_TOOLS) expect(src).toContain(`name: '${name}'`);
	});

	it('resolves a model the way pi --model does, and refuses one it cannot find', async () => {
		const all = [
			{provider: 'anthropic', id: 'claude-sonnet-4-5'},
			{provider: 'anthropic', id: 'claude-haiku-4-5'},
			{provider: 'openai', id: 'gpt-5'},
			{provider: 'azure', id: 'gpt-5'},
		];
		const resolve = await modelResolver({
			getAll: () => all as never,
			hasConfiguredAuth: () => true,
		});
		expect(resolve('openai/gpt-5').model).toEqual({
			provider: 'openai',
			id: 'gpt-5',
		});
		expect(resolve('sonnet:high')).toMatchObject({
			model: {provider: 'anthropic', id: 'claude-sonnet-4-5'},
			thinking: 'high',
		});
		expect(() => resolve('nope-zzz')).toThrow(/not found/);
		// Two authenticated providers serve it: pi refuses to pick one.
		expect(() => resolve('gpt-5')).toThrow(/ambiguous/);
	});

	it('SHIPMATES_SPAWN_COMMAND must be a JSON array of strings', () => {
		expect(piCommand({})).toEqual(['pi']);
		expect(() => piCommand({SHIPMATES_SPAWN_COMMAND: 'pi --x'})).toThrow(
			/JSON array/,
		);
		expect(() => piCommand({SHIPMATES_SPAWN_COMMAND: '[]'})).toThrow();
	});
});
