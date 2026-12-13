import type {
	ArchiveMark,
	Ownership,
	Presence,
	Resumer,
	SessionSetting,
} from 'shipmates';

/**
 * When a message reaches a session, as far as the sender can tell, so an agent
 * can decide from a tool result alone whether to wait for its reply or hand the
 * work elsewhere.
 * - `now`: it reads the message at once (it is idle, or blocked in a wait).
 * - `soon`: something starts it or its run reaches it within seconds.
 * - `held-for-human`: it waits on an item it raised; it reads it after the human acts.
 * - `on-resume`: nothing starts it; only a resume (a human, a returning owner or host) does.
 *
 * Found on 2026-12-13: an orchestrator told an exited child it owned and read
 * "(not live: the message waits until it resumes)" as "nothing will happen
 * until someone resumes it by hand". It spawned a fork to do the work; seconds
 * later the host had loaded the child again to deliver, and two sessions had
 * the same task. The old line was true for a terminal session and false for a
 * host's child or an owner's headless child, and it did not say which.
 */
export type OutlookWhen = 'now' | 'soon' | 'held-for-human' | 'on-resume';

export interface Outlook {
	when: OutlookWhen;
	text: string;
}

export interface OutlookInput {
	sessionFile: string;
	/** Its presence row, live or not (null once pruned). */
	presence: Presence | null;
	/** Its own choices, kept per file whether or not it is live (D40, D42). */
	setting: Pick<SessionSetting, 'wake' | 'waitsForHuman'>;
	ownership: Pick<Ownership, 'via' | 'owner'> | null;
	/** Its archive mark (D24), owned or not: nothing wakes an archived session. */
	archived: ArchiveMark['kind'] | null;
	/** The session asking. */
	self: string;
	ownerLabel: string | null;
	ownerLive: boolean;
	/** A host that loads it again for its mail (D46), and whether that host runs now. */
	resumer: Pick<Resumer, 'name' | 'live'> | null;
}

/** What starts a session that is not live, when it has a message it acts on. */
type Starter =
	| {
			kind: 'host';
			name: string;
			how: 'spawned' | 'unloaded';
			confirmed: boolean;
	  }
	| {kind: 'owner'; mine: boolean}
	| {kind: 'none'; why: string; until?: string};

/**
 * Mirrors the rules that start a session: `planDelivery` for a live one (D3,
 * D37, D41, D43), the owner's wake of a headless child (D29, D40, D42), and a
 * host that loads its sessions again to deliver (wherever's `wakeEvicted`,
 * which follows the same settings).
 */
export function deliveryOutlook(i: OutlookInput): Outlook {
	const p = i.presence;
	if (p?.live) {
		if (p.state === 'waiting-for-session')
			return {
				when: 'now',
				text: 'now: it is blocked in session_wait, and a message ends that wait.',
			};
		if (p.state === 'waiting-for-human' && p.waitingOn)
			return {
				when: 'now',
				text: `now: it is blocked in human_ask on ${p.waitingOn}, and a message ends that wait (the item stays open), unless that question is a dialog in its terminal: then once the human closes it.`,
			};
		// Before `running`: a run that declared waiting with an item open holds
		// non-urgent mail at settle too (`atSettle`, D42).
		if (p.waitsForHuman)
			return {
				when: 'held-for-human',
				text: `held for the human: it waits on an inbox item it raised, so the message joins its next run, which starts when the human answers or types into it${p.state === 'running' ? ' (an urgent message still lands at its next turn end)' : ''}.`,
			};
		// A dialog open in its terminal (`ui_prompt_start`): no item, no `waitingOn`.
		if (p.state === 'waiting-for-human')
			return {
				when: 'held-for-human',
				text: 'after the human closes a dialog open in its terminal (at its turn end if it is running).',
			};
		if (p.state === 'running')
			return {
				when: 'soon',
				text: 'during its current run: it reads it before that run ends (after its current tool batch if urgent).',
			};
		if (!p.wake)
			return {
				when: 'held-for-human',
				text: 'held: it turned waking off, so the message joins its next run, which the human starts.',
			};
		return {
			when: 'now',
			text: 'now: it is idle, so the message starts a turn (or joins the run the human is typing into it).',
		};
	}
	const resume = `\`pi --session ${i.sessionFile}\``;
	if (i.archived)
		return {
			when: 'on-resume',
			text: `only when someone resumes it: it is not live and was ${i.archived}, so nothing starts it.`,
		};
	if (!i.setting.wake)
		return {
			when: 'on-resume',
			text: `only when someone resumes it: it is not live and turned waking off, so nothing starts it (the human: ${resume}).`,
		};
	const s = starter(i);
	if (i.setting.waitsForHuman) {
		const held = (tail: string): Outlook => ({
			when: 'held-for-human',
			text: `held for the human: it is not live and waits on an inbox item it raised, so the message joins its next run: ${tail}.`,
		});
		switch (s.kind) {
			case 'host':
				return held(`${s.name} loads it again once the human answers`);
			case 'owner':
				return held(
					`${s.mine ? 'your own' : "its owner's"} process starts it once the human answers`,
				);
			case 'none':
				return {
					when: 'on-resume',
					text: `only when someone resumes it${s.until ? ` or ${s.until}` : ''}: it waits on an inbox item it raised, but ${s.why}, so the human's answer alone does not start it (the human: ${resume}).`,
				};
		}
	}
	switch (s.kind) {
		case 'host':
			return {
				when: 'soon',
				text: !s.confirmed
					? `within seconds: it was spawned through ${s.name}, which loads it again to deliver, as long as that host is running.`
					: s.how === 'spawned'
						? `within seconds: it was spawned through ${s.name}, which is running and loads it again to deliver.`
						: `within seconds: ${s.name} unloaded it and is running, so it loads the session again to deliver.`,
			};
		case 'owner':
			return {
				when: 'soon',
				text: s.mine
					? 'within seconds: it is your headless child and is not running, so your own process starts it (`pi --session <file> -p`) to deliver.'
					: `within seconds: it is a headless child of ${i.ownerLabel}, which is running and starts it to deliver.`,
			};
		case 'none':
			return {
				when: 'on-resume',
				text: `only when someone resumes it${s.until ? ` or ${s.until}` : ''}: ${s.why} (the human: ${resume}).`,
			};
	}
}

/**
 * A host's mark (D46) comes first: wherever loads again any session it
 * unloaded, a terminal child the human opened there included. Then the owner
 * of a headless child (D29). A mark whose host is down still says why nothing
 * starts it now. Without either, nothing does: every host that reloads a
 * session marks it (an older host cannot open a database with the mark's table, once it restarts).
 */
function starter(i: OutlookInput): Starter {
	const o = i.ownership;
	const r = i.resumer;
	const how = o?.via === 'host' ? 'spawned' : 'unloaded';
	if (r?.live) return {kind: 'host', name: r.name, how, confirmed: true};
	if (o?.via === 'headless' && (o.owner === i.self || i.ownerLive))
		return {kind: 'owner', mine: o.owner === i.self};
	if (r)
		return {
			kind: 'none',
			why: `${r.name} unloaded it and is not running now`,
			until: `${r.name} starts again${o?.via === 'headless' ? ', or its owner runs again' : ''}`,
		};
	if (o?.via === 'host')
		return {kind: 'host', name: 'its host (wherever)', how, confirmed: false};
	if (o?.via === 'headless')
		return {
			kind: 'none',
			why: `its owner ${i.ownerLabel} is not running, and only the owner starts a headless child`,
			until: 'its owner runs again',
		};
	if (o?.via === 'zellij')
		return {
			kind: 'none',
			why: 'its pi in a zellij pane has exited, and nothing restarts it',
		};
	return {
		kind: 'none',
		why: 'it is not live, and no owner or host marked it for loading again, as for a terminal pi that exited',
	};
}

/**
 * What the sender should do next, by outlook. Positive and short: wait for a
 * session that will start; hand off one that will not, withdrawing the message
 * first so a later resume does not do the same work twice.
 */
export function outlookAdvice(when: OutlookWhen): string {
	switch (when) {
		case 'now':
		case 'soon':
			return 'Its reply comes back as a message: wait for it (end your turn, or session_wait on a session_ask). A fork or a new session for the same work would do it twice.';
		case 'held-for-human':
			return 'It acts on this after the human: wait, or raise it with the human (human_ask) if it blocks you. A fork or a new session for the same work would do it twice.';
		case 'on-resume':
			return 'If the work cannot wait for a resume, session_withdraw this message, then hand the work on (session_spawn, with fork to keep its context) or ask the human to resume it (human_ask).';
	}
}

/**
 * The body of `session_spawn`'s result for a child that is not live: while its
 * first prompt is pending, when that prompt reaches it; once read, that its
 * first run is over (no wake is coming: `wakeCandidates` needs a pending message).
 */
export function spawnedNotLive(
	sessionFile: string,
	promptPending: boolean,
	outlook: Outlook,
): string {
	return promptPending
		? `${sessionFile} (not live yet)\n  your prompt reaches it ${outlook.text}`
		: `${sessionFile} (not live: its first run already read your prompt and is done; session_tell it for more work)`;
}
