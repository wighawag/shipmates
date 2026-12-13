import type {ArchiveMark, Ownership, Presence, SessionSetting} from 'shipmates';

/**
 * When a message reaches a session, as far as the sender can tell, so an agent
 * can decide from a tool result alone whether to wait for its reply or hand the
 * work elsewhere.
 * - `now`: it reads the message at once (it is idle, or blocked in a wait).
 * - `soon`: something starts it or its run reaches it within seconds.
 * - `held-for-human`: it waits on an item it raised; it reads it after the human acts.
 * - `on-resume`: nothing starts it; only a resume (a human, a returning owner) does.
 * - `unknown`: depends on where it ran, which this process cannot see.
 *
 * Found on 2026-12-13: an orchestrator told an exited child it owned and read
 * "(not live: the message waits until it resumes)" as "nothing will happen
 * until someone resumes it by hand". It spawned a fork to do the work; seconds
 * later the host had loaded the child again to deliver, and two sessions had
 * the same task. The old line was true for a terminal session and false for a
 * host's child or an owner's headless child, and it did not say which.
 */
export type OutlookWhen =
	'now' | 'soon' | 'held-for-human' | 'on-resume' | 'unknown';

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
}

/** What starts a session that is not live, when it has a message it acts on. */
type Starter =
	| {kind: 'host'}
	| {kind: 'owner'; mine: boolean}
	| {kind: 'none'; why: string; until?: string}
	| {kind: 'unknown'};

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
				return held('its host loads it again once the human answers');
			case 'owner':
				return held(
					`${s.mine ? 'your own' : "its owner's"} process starts it once the human answers`,
				);
			// Its run after the human cannot be told apart from here: say both.
			case 'unknown':
				return {
					when: 'unknown',
					text: `held for the human, then depends on where it ran: it is not live and waits on an inbox item it raised. Once the human answers, wherever loads it again if wherever unloaded it; a terminal pi that exited waits until someone resumes it (${resume}).`,
				};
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
				text: 'within seconds: it was spawned through its host (wherever), which loads it again to deliver, as long as that host is running.',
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
		case 'unknown':
			return {
				when: 'unknown',
				text: `depends on where it ran, which this process cannot see: if wherever's server unloaded it (an idle server session), wherever loads it again within seconds to deliver; if it was a terminal pi that exited, it waits until someone resumes it (${resume}).`,
			};
	}
}

function starter(i: OutlookInput): Starter {
	const o = i.ownership;
	if (o?.via === 'host') return {kind: 'host'};
	if (o?.via === 'headless') {
		if (o.owner === i.self) return {kind: 'owner', mine: true};
		if (i.ownerLive) return {kind: 'owner', mine: false};
		return {
			kind: 'none',
			why: `its owner ${i.ownerLabel} is not running, and only the owner starts a headless child`,
			until: 'its owner runs again',
		};
	}
	if (o?.via === 'zellij')
		return {
			kind: 'none',
			why: 'its pi in a zellij pane has exited, and nothing restarts it',
		};
	return {kind: 'unknown'};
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
		case 'unknown':
			return 'Once it should have started (within seconds, or after the human answers if it waits on them), check with session_read whether it came up (live) before handing the work on; if you do hand it on, session_withdraw this message first, so a later resume does not do the same work twice.';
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
