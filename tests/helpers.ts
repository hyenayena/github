import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {after} from 'node:test';
import type {CommandContext, CredentialAccount, Credentials, Logger, StyledBlock} from '../../../src/api.js';
import type {HttpClient, HttpResponse} from '../src/deps/http.js';
import type {Git} from '../src/git.js';
import type {Deps} from '../src/session.js';

export const TOKEN = 'ghp_' + 'Tok3nValue'.repeat(4).slice(0, 36);
export const TOKEN2 = 'github_pat_' + '11ABCDEFG0_'.repeat(8);

const dirs: string[] = [];
export async function tmp(): Promise<string> {
	const d = await realpath(await mkdtemp(path.join(tmpdir(), 'yena-github-')));
	dirs.push(d);
	return d;
}
after(() => Promise.all(dirs.map(d => rm(d, {recursive: true, force: true}))));

export function recordingLog() {
	const records: {level: string; msg: string; fields?: Record<string, unknown>}[] = [];
	const redactors: ((t: string) => string)[] = [];
	const push = (level: string) => (msg: string, fields?: unknown) => void records.push({level, msg, ...(fields !== undefined && {fields: fields as Record<string, unknown>})});
	const log: Logger = {
		error: push('error'),
		warn: push('warn'),
		info: push('info'),
		debug: push('debug'),
		child: () => log,
		addRedactor: r => void redactors.push(r),
	};
	return {log, records, redactors};
}

type Account = {name: string; token?: string; login?: string; disabled?: boolean};

export function fakeCredentials(accounts: Account[], opts: {denied?: boolean} = {}) {
	const reads: string[] = [];
	const info = (a: Account): CredentialAccount => ({
		name: a.name,
		kind: 'github',
		fields: a.login ? {login: a.login} : {},
		secrets: a.token ? ['token'] : [],
		disabled: a.disabled ?? false,
		missing: [],
	});
	const denied = () => Object.assign(new Error('github may not read credentials. Allow it'), {code: 'CREDENTIAL_ACCESS'});
	const credentials: Credentials = {
		available: () => true,
		grants: async () => [],
		list: async kind => {
			if (opts.denied) throw denied();
			return accounts.filter(a => kind === undefined || kind === 'github').map(info);
		},
		read: async (name, field) => {
			if (opts.denied) throw denied();
			reads.push(`${name}.${field}`);
			const a = accounts.find(x => x.name === name);
			if (!a) throw new Error(`Account "${name}" does not exist`);
			return a.disabled ? undefined : a.token;
		},
		write: async () => {
			throw new Error('not in tests');
		},
		create: async () => {
			throw new Error('not in tests');
		},
		remove: async () => {
			throw new Error('not in tests');
		},
	};
	return {credentials, reads};
}

export type Sent = {method: string; url: string; headers: Record<string, string>; json?: unknown};
type Reply = {status?: number; json?: unknown; text?: string; headers?: Record<string, string>};
export type Route = (req: Sent) => Reply | undefined;

const encoder = new TextEncoder();

function response(url: string, r: Reply): HttpResponse {
	const text = r.text ?? (r.json !== undefined ? JSON.stringify(r.json) : '');
	const body = encoder.encode(text);
	const status = r.status ?? 200;
	return {
		url,
		status,
		statusText: '',
		ok: status >= 200 && status < 300,
		headers: r.headers ?? {},
		body,
		redirects: 0,
		ms: 1,
		text: () => text,
		json: <T>() => JSON.parse(text) as T,
	};
}

/** An HttpClient that answers from routes and records every request (headers included). */
export function fakeHttp(routes: Route[]) {
	const sent: Sent[] = [];
	const answer = (req: Sent): HttpResponse => {
		sent.push(req);
		for (const route of routes) {
			const r = route(req);
			if (r) return response(req.url, r);
		}
		return response(req.url, {status: 404, json: {message: 'Not Found'}});
	};
	const http = {
		request: async (req: {method?: string; url: string | URL; headers?: Record<string, string>; json?: unknown}) =>
			answer({method: req.method ?? 'GET', url: String(req.url), headers: {...(req.headers ?? {})}, ...(req.json !== undefined && {json: req.json})}),
		get: async (url: string | URL, options: {headers?: Record<string, string>} = {}) => answer({method: 'GET', url: String(url), headers: {...(options.headers ?? {})}}),
	} as unknown as HttpClient;
	return {http, sent};
}

/** Matches METHOD and a path on api.github.com (query ignored). */
export const on =
	(method: string, pathname: string, reply: Reply | ((req: Sent) => Reply)): Route =>
	req => {
		const url = new URL(req.url);
		if (req.method !== method || url.origin !== 'https://api.github.com' || url.pathname !== pathname) return undefined;
		return typeof reply === 'function' ? reply(req) : reply;
	};

export function fakeGit(repos: Record<string, {remote?: string; branch?: string; account?: string}>): Git {
	return async (dir, args) => {
		const repo = repos[dir];
		if (!repo) return undefined;
		const cmd = args.join(' ');
		if (cmd === 'rev-parse --show-toplevel') return dir;
		if (cmd === 'remote get-url origin') return repo.remote;
		if (cmd === 'symbolic-ref --quiet --short HEAD') return repo.branch;
		if (cmd === 'config --local --get yena.account') return repo.account;
		return undefined;
	};
}

export function makeDeps(opts: {accounts?: Account[]; routes?: Route[]; git?: Git; roots?: string[]; denied?: string[]; credentialsDenied?: boolean} = {}) {
	const {credentials, reads} = fakeCredentials(opts.accounts ?? [{name: 'yena', token: TOKEN, login: 'yenahyena'}], {...(opts.credentialsDenied && {denied: true})});
	const {http, sent} = fakeHttp(opts.routes ?? []);
	const {log, records, redactors} = recordingLog();
	const deps: Deps = {credentials, log, http: () => http, git: opts.git ?? fakeGit({}), files: {roots: opts.roots ?? [], denied: opts.denied ?? []}};
	return {deps, sent, reads, records, redactors};
}

export function makeCtx(extra: Partial<CommandContext> = {}) {
	const printed: string[] = [];
	const blocks: StyledBlock[] = [];
	const ctx: CommandContext = {print: t => void printed.push(t), printStyled: b => void blocks.push(...b), clear() {}, exit() {}, ...extra};
	const all = () => [...printed, JSON.stringify(blocks)].join('\n');
	return {ctx, printed, blocks, all};
}
