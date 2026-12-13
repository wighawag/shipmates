import type {Presence} from 'shipmates';
import {describe, expect, it} from 'vitest';
import {
	deliveryOutlook,
	outlookAdvice,
	spawnedNotLive,
	type OutlookInput,
} from '../src/outlook.js';

const ME = '/s/me.jsonl';
const CHILD = '/s/child.jsonl';

const presence = (over: Partial<Presence> = {}): Presence => ({
	sessionFile: CHILD,
	sessionId: null,
	cwd: '/w',
	branch: null,
	roles: [],
	state: 'idle',
	status: null,
	refs: [],
	waitingOn: null,
	wake: true,
	declaredWaiting: false,
	waitsForHuman: false,
	live: true,
	pid: 1,
	updatedAt: 0,
	settledAt: null,
	...over,
});

const input = (over: Partial<OutlookInput> = {}): OutlookInput => ({
	sessionFile: CHILD,
	presence: null,
	setting: {wake: true, waitsForHuman: false},
	ownership: null,
	archived: null,
	self: ME,
	ownerLabel: null,
	ownerLive: false,
	resumer: null,
	...over,
});

const owned = (via: 'host' | 'headless' | 'zellij' | 'recorded', owner = ME) =>
	({via, owner}) as const;

describe('when a message reaches a session (deliveryOutlook)', () => {
	it('live: idle starts now, running reads it in its run, a blocking wait ends now', () => {
		expect(deliveryOutlook(input({presence: presence()})).when).toBe('now');
		expect(
			deliveryOutlook(input({presence: presence({state: 'running'})})).when,
		).toBe('soon');
		expect(
			deliveryOutlook(
				input({presence: presence({state: 'waiting-for-session'})}),
			).when,
		).toBe('now');
		const asking = deliveryOutlook(
			input({
				presence: presence({state: 'waiting-for-human', waitingOn: 'h_1'}),
			}),
		);
		expect(asking.when).toBe('now');
		expect(asking.text).toContain('h_1');
	});

	it('live: declared waiting on an item, or waking off, holds it for the human', () => {
		expect(
			deliveryOutlook(
				input({
					presence: presence({state: 'waiting-for-human', waitsForHuman: true}),
				}),
			).when,
		).toBe('held-for-human');
		expect(
			deliveryOutlook(input({presence: presence({wake: false})})).when,
		).toBe('held-for-human');
	});

	// The 2026-12-13 case: an exited child spawned through a host is loaded
	// again to deliver, so the sender must not read "waits until it resumes".
	it("not live, a host's child: within seconds, never 'waits until it resumes'", () => {
		const o = deliveryOutlook(input({ownership: owned('host')}));
		expect(o.when).toBe('soon');
		expect(o.text).toMatch(/^within seconds: .*host/);
		expect(o.text).not.toMatch(/resume/);
	});

	it("not live, a headless child: its owner's process starts it, if the owner runs", () => {
		const mine = deliveryOutlook(input({ownership: owned('headless')}));
		expect(mine.when).toBe('soon');
		expect(mine.text).toContain('your own process starts it');
		const theirs = (ownerLive: boolean) =>
			deliveryOutlook(
				input({
					ownership: owned('headless', '/s/orch.jsonl'),
					ownerLabel: 'orchestrator:x',
					ownerLive,
				}),
			);
		expect(theirs(true).when).toBe('soon');
		expect(theirs(true).text).toContain('orchestrator:x, which is running');
		expect(theirs(false).when).toBe('on-resume');
		expect(theirs(false).text).toContain(`pi --session ${CHILD}`);
	});

	it('not live, a zellij child: only a resume', () => {
		const o = deliveryOutlook(input({ownership: owned('zellij')}));
		expect(o.when).toBe('on-resume');
		expect(o.text).toContain(`pi --session ${CHILD}`);
	});

	it('not live, not owned and no host mark: only a resume', () => {
		for (const ownership of [null, owned('recorded')]) {
			const o = deliveryOutlook(input({ownership}));
			expect(o.when).toBe('on-resume');
			expect(o.text).toContain('no owner or host marked it');
		}
	});

	// D46: the case D45 could not tell apart, a session wherever unloaded.
	it("a host's mark: within seconds while the host runs, on its restart when not", () => {
		const up = {name: 'wherever', live: true};
		const down = {name: 'wherever', live: false};
		for (const ownership of [
			null,
			owned('zellij'),
			owned('headless', '/s/orch.jsonl'),
		]) {
			const o = deliveryOutlook(input({ownership, resumer: up}));
			expect(o.when).toBe('soon');
			expect(o.text).toBe(
				'within seconds: wherever unloaded it and is running, so it loads the session again to deliver.',
			);
			const d = deliveryOutlook(input({ownership, resumer: down}));
			expect(d.when).toBe('on-resume');
			expect(d.text).toMatch(
				/^only when someone resumes it or wherever starts again(, or its owner runs again)?: wherever unloaded it and is not running now/,
			);
		}
		const child = deliveryOutlook(
			input({ownership: owned('host'), resumer: up}),
		);
		expect(child.text).toBe(
			'within seconds: it was spawned through wherever, which is running and loads it again to deliver.',
		);
		expect(
			deliveryOutlook(input({ownership: owned('host'), resumer: down})).when,
		).toBe('on-resume');
		// A live owner still wakes its headless child while the host is down.
		expect(
			deliveryOutlook(input({ownership: owned('headless'), resumer: down}))
				.when,
		).toBe('soon');
		// Waiting for the human: the host loads it once the human answers.
		const held = deliveryOutlook(
			input({resumer: up, setting: {wake: true, waitsForHuman: true}}),
		);
		expect(held.when).toBe('held-for-human');
		expect(held.text).toContain(
			'wherever loads it again once the human answers',
		);
		// Its own settings and an archive still come first.
		expect(
			deliveryOutlook(input({resumer: up, archived: 'deleted'})).when,
		).toBe('on-resume');
	});

	it('not live: waking off and an archive come first, owned or not', () => {
		for (const ownership of [owned('host'), owned('headless'), null]) {
			expect(
				deliveryOutlook(
					input({ownership, setting: {wake: false, waitsForHuman: false}}),
				).when,
			).toBe('on-resume');
			const archived = deliveryOutlook(
				input({ownership, archived: 'archived'}),
			);
			expect(archived.when).toBe('on-resume');
			expect(archived.text).not.toContain('wherever loads it');
		}
	});

	it('not live and waiting for the human: held only when something starts it on the answer', () => {
		const waiting = {wake: true, waitsForHuman: true};
		for (const ownership of [owned('host'), owned('headless')])
			expect(deliveryOutlook(input({ownership, setting: waiting})).when).toBe(
				'held-for-human',
			);
		expect(deliveryOutlook(input({setting: waiting})).when).toBe('on-resume');
		// Nothing starts these, not even the human's answer: say so, never "wait".
		const zellij = deliveryOutlook(
			input({ownership: owned('zellij'), setting: waiting}),
		);
		expect(zellij.when).toBe('on-resume');
		expect(zellij.text).toBe(
			`only when someone resumes it: it waits on an inbox item it raised, but its pi in a zellij pane has exited, and nothing restarts it, so the human's answer alone does not start it (the human: \`pi --session ${CHILD}\`).`,
		);
		const orphan = deliveryOutlook(
			input({
				ownership: owned('headless', '/s/orch.jsonl'),
				ownerLabel: 'orchestrator:x',
				setting: waiting,
			}),
		);
		expect(orphan.when).toBe('on-resume');
		expect(orphan.text).toMatch(
			/^only when someone resumes it or its owner runs again: it waits on an inbox item it raised, but its owner orchestrator:x is not running/,
		);
	});

	it('live: a run that declared waiting with an item open holds non-urgent mail', () => {
		const o = deliveryOutlook(
			input({presence: presence({state: 'running', waitsForHuman: true})}),
		);
		expect(o.when).toBe('held-for-human');
		expect(o.text).toContain('an urgent message still lands');
	});

	it('live: a dialog in its terminal is not an inbox item', () => {
		const settled = deliveryOutlook(
			input({presence: presence({state: 'waiting-for-human'})}),
		);
		expect(settled.when).toBe('held-for-human');
		expect(settled.text).toContain('closes a dialog');
		expect(settled.text).not.toContain('inbox item');
	});

	it('a dead presence row reads as not live', () => {
		expect(
			deliveryOutlook(
				input({presence: presence({live: false}), ownership: owned('host')}),
			).when,
		).toBe('soon');
	});
});

describe("session_spawn's result for a child that is not live (spawnedNotLive)", () => {
	const soon = deliveryOutlook(input({ownership: owned('headless')}));
	it('while its first prompt is pending, says when it reaches it', () => {
		expect(spawnedNotLive(CHILD, true, soon)).toBe(
			`${CHILD} (not live yet)\n  your prompt reaches it ${soon.text}`,
		);
	});
	it('once read, promises no wake', () => {
		const t = spawnedNotLive(CHILD, false, soon);
		expect(t).toContain('already read your prompt');
		expect(t).not.toContain('within seconds');
	});
});

describe('what the sender should do next (outlookAdvice)', () => {
	it('waits for a session that will start, and warns a fork would do the work twice', () => {
		for (const w of ['now', 'soon', 'held-for-human'] as const)
			expect(outlookAdvice(w)).toContain('would do it twice');
	});
	it('hands the work on only on a resume, withdrawing the message first', () => {
		expect(outlookAdvice('on-resume')).toMatch(
			/session_withdraw this message, then hand the work on/,
		);
	});
});
