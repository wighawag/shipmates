import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

const src = path.resolve(
	path.dirname(new URL(import.meta.url).pathname),
	'../src',
);
const pkg = JSON.parse(
	fs.readFileSync(path.resolve(src, '../package.json'), 'utf8'),
) as {peerDependencies: Record<string, string>};

// pi loads an extension with jiti, whose aliases resolve pi's own packages
// only in modules it transforms. A built module that names a peer dependency
// only in a dynamic import() is loaded natively (measured), so Node looks for
// it beside the installed extension, where it is not: session_spawn with a
// model, and fork, failed with "Cannot find package
// '@earendil-works/pi-coding-agent'" from a nix install while every test here
// passed, since the tests load src/ from the workspace, where it resolves.
describe('packaging', () => {
	it('imports peer dependencies statically, never with import()', () => {
		const offenders: string[] = [];
		for (const file of fs.readdirSync(src)) {
			if (!file.endsWith('.ts')) continue;
			const text = fs.readFileSync(path.join(src, file), 'utf8');
			for (const dep of Object.keys(pkg.peerDependencies))
				if (text.includes(`import('${dep}`)) offenders.push(`${file}: ${dep}`);
		}
		expect(offenders).toEqual([]);
	});
});
