import assert from 'node:assert/strict';
import {mkdir, symlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {test} from 'node:test';
import {readTextFile} from '../src/files.js';
import {tmp} from './helpers.js';

async function setup() {
	const root = await tmp();
	const work = path.join(root, 'workplace');
	const data = path.join(root, 'data');
	await mkdir(path.join(work, 'proj', '.git'), {recursive: true});
	await mkdir(path.join(data, 'account', 'secrets'), {recursive: true});
	await writeFile(path.join(work, 'proj', 'body.md'), 'Hello\nworld');
	await writeFile(path.join(work, 'proj', '.env'), 'X=1');
	await writeFile(path.join(work, 'proj', 'id_ed25519'), 'key');
	await writeFile(path.join(work, 'proj', 'server.pem'), 'pem');
	await writeFile(path.join(work, 'proj', '.git', 'config'), '[core]');
	await writeFile(path.join(data, 'account', 'secrets', 'a.json'), '{}');
	await writeFile(path.join(root, 'outside.md'), 'outside');
	await writeFile(path.join(work, 'proj', 'big.md'), 'x'.repeat(70 * 1024));
	await writeFile(path.join(work, 'proj', 'bin.dat'), Buffer.from([1, 0, 2]));
	await writeFile(path.join(work, 'proj', 'latin1.txt'), Buffer.from([0xff, 0xfe, 0x41]));
	await symlink(path.join(data, 'account', 'secrets', 'a.json'), path.join(work, 'proj', 'innocent.md'));
	await symlink(path.join(root, 'outside.md'), path.join(work, 'proj', 'out.md'));
	await mkdir(path.join(work, 'data-link'));
	return {root, work, data, rules: {roots: [work], denied: [data]}};
}

const refused = (p: Promise<unknown>, message: RegExp) => assert.rejects(p, (e: Error & {kind?: string}) => (e.kind === 'invalid' || e.kind === 'not-found') && message.test(e.message));

test('a text file in a root is read', async () => {
	const {work, rules} = await setup();
	assert.equal(await readTextFile(path.join(work, 'proj', 'body.md'), rules), 'Hello\nworld');
});

test('outside the roots, through a link, in yena’s data or a secret file: refused', async () => {
	const {root, work, data, rules} = await setup();
	await refused(readTextFile('proj/body.md', rules), /absolute path/);
	await refused(readTextFile(path.join(root, 'outside.md'), rules), /come only from/);
	await refused(readTextFile(path.join(work, 'proj', 'out.md'), rules), /come only from/);
	await refused(readTextFile(path.join(work, 'proj', 'innocent.md'), rules), /come only from/);
	await refused(readTextFile(path.join(work, 'proj', '.env'), rules), /where secrets are kept/);
	await refused(readTextFile(path.join(work, 'proj', 'id_ed25519'), rules), /where secrets are kept/);
	await refused(readTextFile(path.join(work, 'proj', 'server.pem'), rules), /where secrets are kept/);
	await refused(readTextFile(path.join(work, 'proj', '.git', 'config'), rules), /where secrets are kept/);
	await refused(readTextFile(path.join(work, 'proj', 'missing.md'), rules), /No such file/);
	const inside = {roots: [path.dirname(data)], denied: [data]};
	await refused(readTextFile(path.join(data, 'account', 'secrets', 'a.json'), inside), /yena's own data/);
});

test('too large, binary or not UTF-8: refused', async () => {
	const {work, rules} = await setup();
	await refused(readTextFile(path.join(work, 'proj', 'big.md'), rules), /larger than 64 KiB/);
	await refused(readTextFile(path.join(work, 'proj', 'bin.dat'), rules), /Not a text file/);
	await refused(readTextFile(path.join(work, 'proj', 'latin1.txt'), rules), /Not UTF-8 text/);
	await refused(readTextFile(path.join(work, 'data-link'), rules), /Not a regular file/);
});
