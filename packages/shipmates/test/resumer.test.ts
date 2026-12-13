import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {describe, expect, it} from 'vitest';
import {openShipmates} from '../src/index.js';
import {MIGRATIONS} from '../src/store.js';
import {A, B, tempDir, world} from './helpers.js';

const DAY = 86_400_000;

// D46: a host that loads a session again for its mail says so, so a sender
// can tell that session from a terminal pi that exited (neither has presence).
describe('a host marks the sessions it loads again for their mail (D46)', () => {
	it('a mark names the host and whether its process runs now, read from any process', () => {
		const w = world();
		const host = w.open(1);
		const sender = w.open(2);
		expect(sender.k.resumer(A)).toBeNull();
		host.k.markResumer(A, {name: 'wherever'});
		expect(sender.k.resumer(A)).toMatchObject({
			sessionFile: A,
			name: 'wherever',
			live: true,
		});
		// The sender's probe decides liveness: the host process died.
		sender.probe.dead.add(1);
		expect(sender.k.resumer(A)!.live).toBe(false);
		// A restarted host marks again with its own identity.
		const restarted = w.open(3);
		restarted.k.markResumer(A, {name: 'wherever'});
		expect(sender.k.resumer(A)!.live).toBe(true);
		restarted.k.clearResumer(A);
		expect(sender.k.resumer(A)).toBeNull();
		expect(sender.k.resumer(B)).toBeNull();
	});

	it('is kept while the transcript exists, and pruned 30 days after it is gone', () => {
		const w = world();
		const {k, probe} = w.open(1);
		const dir = tempDir();
		const kept = path.join(dir, 'kept.jsonl');
		const gone = path.join(dir, 'gone.jsonl');
		fs.writeFileSync(kept, '');
		k.markResumer(kept, {name: 'wherever'});
		k.markResumer(gone, {name: 'wherever'});
		probe.dead.add(1); // a dead host keeps its marks: it reloads on start
		w.advance(31 * DAY);
		k.prune();
		expect(k.resumer(kept)).not.toBeNull();
		expect(k.resumer(gone)).toBeNull();
	});

	it('a schema-3 database migrates to an empty resumer table', () => {
		const dir = tempDir();
		const db = new DatabaseSync(path.join(dir, 'shipmates.db'));
		db.exec('PRAGMA journal_mode = WAL');
		for (const m of MIGRATIONS.slice(0, 3)) db.exec(m);
		db.prepare(
			`INSERT INTO meta(key, value) VALUES('schema_version', '3')`,
		).run();
		db.close();
		const k = openShipmates({stateDir: dir});
		try {
			expect(k.resumer(A)).toBeNull();
			k.markResumer(A, {name: 'wherever'});
			expect(k.resumer(A)!.live).toBe(true);
		} finally {
			k.close();
		}
	});
});
