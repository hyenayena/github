import {execFile} from 'node:child_process';
import path from 'node:path';

export type Git = (dir: string, args: string[]) => Promise<string | undefined>;

const TIMEOUT_MS = 10_000;

// No hooks, no fsmonitor, no pager, no prompt; only PATH and HOME from yena's environment (never a token or an agent).
export const runGit: Git = (dir, args) =>
	new Promise(resolve => {
		execFile(
			'git',
			['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', dir, ...args],
			{timeout: TIMEOUT_MS, maxBuffer: 64 * 1024, env: {PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: process.env['HOME'] ?? '/root', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C'}},
			(error, stdout) => resolve(error ? undefined : stdout.trim()),
		);
	});

export type Repo = {owner: string; name: string};

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

export function parseRepo(text: string): Repo {
	const m = /^([^/\s]+)\/([^/\s]+)$/.exec(text);
	if (!m || !OWNER.test(m[1]!) || !NAME.test(m[2]!) || m[2] === '.' || m[2] === '..') {
		throw Object.assign(new Error(`Not a repository: "${text.slice(0, 80)}" (owner/name)`), {kind: 'invalid'});
	}
	return {owner: m[1]!, name: m[2]!.replace(/\.git$/, '')};
}

/** owner/name of a github.com remote URL (ssh, scp-like or https), else undefined. */
export function repoOfRemote(url: string): Repo | undefined {
	const m = /^(?:git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/|https:\/\/(?:[^@/]+@)?github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url.trim());
	if (!m) return undefined;
	try {
		return parseRepo(`${m[1]}/${m[2]}`);
	} catch {
		return undefined;
	}
}

export type Checkout = {root: string; repo?: Repo; branch?: string; account?: string};

export async function readCheckout(git: Git, dir: string, remote = 'origin'): Promise<Checkout> {
	if (!path.isAbsolute(dir)) throw Object.assign(new Error('Give --dir as an absolute path'), {kind: 'invalid'});
	if (!/^[A-Za-z0-9._-]{1,64}$/.test(remote)) throw Object.assign(new Error('Invalid remote name'), {kind: 'invalid'});
	const root = await git(dir, ['rev-parse', '--show-toplevel']);
	if (!root) throw Object.assign(new Error(`${dir.slice(0, 200)} is not a git repository`), {kind: 'not-found'});
	const [url, branch, account] = await Promise.all([
		git(root, ['remote', 'get-url', remote]),
		git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
		git(root, ['config', '--local', '--get', 'yena.account']),
	]);
	const repo = url ? repoOfRemote(url) : undefined;
	return {root, ...(repo && {repo}), ...(branch && {branch}), ...(account && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(account) && {account})};
}
