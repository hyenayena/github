import {constants as fsConstants} from 'node:fs';
import {open, realpath} from 'node:fs/promises';
import path from 'node:path';

export const MAX_TEXT_FILE = 64 * 1024;

// Names that hold credentials by convention: never read for GitHub, whatever is inside.
const SECRET_NAME = /^(\.env(\..*)?|\.netrc|\.npmrc|\.pypirc|\.pgpass|\.git-credentials|credentials(\.json)?|id_[a-z0-9]+|.*\.(pem|key|p12|pfx|kdbx|jks|keystore|ovpn))$/i;
const SECRET_DIR = new Set(['.git', '.ssh', '.gnupg', '.aws', '.docker', '.kube', '.yena', '.yenapi', '.claude', '.config']);

export type FileRules = {
	/** Folders a text file may come from (the workplace, stages, the temp dir). */
	roots: string[];
	/** Folders it never comes from, even inside a root (yena's data). */
	denied: string[];
};

const fail = (message: string) => Object.assign(new Error(message), {kind: 'invalid'});

const inside = (dir: string, p: string) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

async function real(p: string): Promise<string | undefined> {
	try {
		return await realpath(p);
	} catch {
		return undefined;
	}
}

/** A text file for a body (UTF-8, at most 64 KiB), only from the allowed folders, after links are resolved. */
export async function readTextFile(file: string, rules: FileRules, max = MAX_TEXT_FILE): Promise<string> {
	if (!path.isAbsolute(file)) throw fail('Give the file as an absolute path');
	const resolved = await real(file);
	if (resolved === undefined) throw Object.assign(new Error(`No such file: ${file.slice(0, 200)}`), {kind: 'not-found'});
	const roots = (await Promise.all(rules.roots.map(real))).filter((r): r is string => r !== undefined);
	const denied = (await Promise.all(rules.denied.map(async d => (await real(d)) ?? path.resolve(d)))).filter(Boolean);
	if (!roots.some(r => inside(r, resolved))) throw fail(`Files for GitHub come only from ${rules.roots.join(', ')}`);
	if (denied.some(d => inside(d, resolved))) throw fail("yena's own data is never sent to GitHub");
	const parts = resolved.split(path.sep);
	if (SECRET_NAME.test(path.basename(resolved)) || parts.some(p => SECRET_DIR.has(p))) throw fail('That file is where secrets are kept; it is never sent to GitHub');
	const handle = await open(resolved, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
	try {
		const st = await handle.stat();
		if (!st.isFile()) throw fail('Not a regular file');
		if (st.size > max) throw fail(`The file is larger than ${Math.round(max / 1024)} KiB`);
		const buf = await handle.readFile();
		if (buf.includes(0)) throw fail('Not a text file');
		const text = new TextDecoder('utf-8', {fatal: true}).decode(buf);
		return text;
	} catch (err) {
		if (err instanceof TypeError) throw fail('Not UTF-8 text');
		throw err;
	} finally {
		await handle.close();
	}
}
