import type {Logger} from '../../../src/api.js';
import {HttpError, type HttpClient, type HttpResponse} from './deps/http.js';
import {refuseSecrets, scrub, type Token} from './secret.js';

export const API = 'https://api.github.com';
const API_ORIGIN = new URL(API).origin;
const VERSION = '2022-11-28';
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_MESSAGE = 300;
const UNSAFE_PATH = new RegExp('[\\u0000-\\u001f\\u007f\\\\]');
// Actions logs and artifacts redirect to short-lived signed URLs on these hosts; the token never goes there.
const DOWNLOAD_HOSTS = [/^[a-z0-9-]+\.actions\.githubusercontent\.com$/, /^[a-z0-9-]+\.blob\.core\.windows\.net$/, /^objects\.githubusercontent\.com$/];

export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export type Query = Record<string, string | number | boolean | undefined>;

export type Request = {
	method?: Method;
	path: string;
	query?: Query;
	json?: unknown;
	accept?: string;
	/** Follow a redirect to GitHub's download hosts (without the token): Actions logs. */
	download?: boolean;
	maxBytes?: number;
};

export type Reply = {status: number; headers: Record<string, string>; text: string; json<T = unknown>(): T};

export type GitHub = {
	account: string;
	/** classic, fine-grained…: from the token's prefix, never its value. */
	tokenType: string;
	request(req: Request): Promise<Reply>;
	get<T = unknown>(path: string, query?: Query): Promise<T>;
	send<T = unknown>(method: Exclude<Method, 'GET'>, path: string, json?: unknown): Promise<T>;
	graphql<T = unknown>(query: string, variables: Record<string, unknown>): Promise<T>;
};

const fail = (kind: 'not-found' | 'invalid' | 'failed', message: string) => Object.assign(new Error(message), {kind});

/** Only a path on api.github.com: a scheme, a host, `//`, `..` or a control character never makes a URL. */
export function apiUrl(path: string, query: Query = {}): URL {
	if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.length > 2000) throw fail('invalid', 'A GitHub API path starts with one "/"');
	if (UNSAFE_PATH.test(path)) throw fail('invalid', 'The path has a control character or a backslash');
	const segments = path.split('?')[0]!.split('/').map(s => {
		try {
			return decodeURIComponent(s);
		} catch {
			throw fail('invalid', 'The path has a malformed escape');
		}
	});
	if (segments.some(s => s === '..' || s === '.' || s.includes('\\') || /(^|\/)\.\.?(\/|$)/.test(s))) throw fail('invalid', 'The path has a "." or ".." segment');
	const url = new URL(path, API);
	if (url.origin !== API_ORIGIN) throw fail('invalid', 'Only api.github.com is reached');
	for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
	return url;
}

const clip = (s: string) => (s.length > MAX_MESSAGE ? `${s.slice(0, MAX_MESSAGE)}…` : s);

function githubMessage(res: HttpResponse): string {
	try {
		const body = JSON.parse(res.text()) as {message?: unknown; errors?: unknown};
		const parts: string[] = [];
		if (typeof body.message === 'string') parts.push(body.message);
		if (Array.isArray(body.errors)) {
			for (const e of body.errors.slice(0, 5)) {
				if (typeof e === 'string') parts.push(e);
				else if (e && typeof e === 'object') {
					const o = e as Record<string, unknown>;
					const text = typeof o['message'] === 'string' ? o['message'] : [o['resource'], o['field'], o['code']].filter(x => typeof x === 'string').join(' ');
					if (text) parts.push(text);
				}
			}
		}
		return clip(scrub(parts.join('; ')));
	} catch {
		return '';
	}
}

function statusError(res: HttpResponse, account: string, path: string): Error {
	const said = githubMessage(res);
	const why = said ? `: ${said}` : '';
	const where = path.split('?')[0]!.slice(0, 120);
	if (res.status === 401) return fail('failed', `GitHub refused the token of account "${account}" (expired, revoked or wrong). Set a new one (only you type it): account secret ${account} token`);
	if ((res.status === 403 || res.status === 429) && (res.headers['x-ratelimit-remaining'] === '0' || res.headers['retry-after'] !== undefined)) {
		const reset = Number(res.headers['x-ratelimit-reset']);
		const at = Number.isFinite(reset) && reset > 0 ? ` until ${new Date(reset * 1000).toISOString().slice(11, 16)} UTC` : '';
		return fail('failed', `GitHub's rate limit for account "${account}" is used up${at}`);
	}
	if (res.status === 403) return fail('failed', `GitHub refused (403)${why}. The token of "${account}" may lack a permission for this`);
	if (res.status === 404) return fail('not-found', `Not found on GitHub: ${where} (or the token of "${account}" cannot see it)`);
	if (res.status === 409 || res.status === 422) return fail('invalid', `GitHub did not accept it (${res.status})${why}`);
	return fail('failed', `GitHub answered ${res.status}${why}`);
}

export function createGitHub(deps: {http: HttpClient; token: Token; account: string; log: Logger}): GitHub {
	const {http, token, account, log} = deps;

	async function download(location: string, maxBytes: number): Promise<HttpResponse> {
		let url: URL;
		try {
			url = new URL(location);
		} catch {
			throw fail('failed', 'GitHub sent a broken download address');
		}
		if (url.protocol !== 'https:' || !DOWNLOAD_HOSTS.some(h => h.test(url.hostname))) throw fail('failed', `GitHub sent a download from an unexpected host (${url.hostname.slice(0, 80)}); not fetched`);
		const res = await http.get(url, {headers: {'user-agent': 'yena-github'}, timeoutMs: TIMEOUT_MS, maxBytes, redirects: 0});
		if (res.status >= 400) throw fail('failed', `The download failed (${res.status})`);
		return res;
	}

	async function request(req: Request): Promise<Reply> {
		const method = req.method ?? 'GET';
		// The URL is a way out too (search queries, label names): it is checked like a body.
		refuseSecrets({path: req.path, query: req.query ?? {}, ...(req.json !== undefined && {json: req.json})});
		let url = apiUrl(req.path, req.query);
		const maxBytes = Math.min(req.maxBytes ?? MAX_BYTES, MAX_BYTES);
		const started = Date.now();
		let res: HttpResponse;
		try {
			for (let hops = 0; ; hops++) {
				res = await http.request({
					method,
					url,
					headers: {
						authorization: `Bearer ${token.reveal()}`,
						accept: req.accept ?? 'application/vnd.github+json',
						'x-github-api-version': VERSION,
						'user-agent': 'yena-github',
					},
					...(req.json !== undefined && {json: req.json}),
					timeoutMs: TIMEOUT_MS,
					maxBytes,
					redirects: 0,
				});
				const location = res.headers['location'];
				if (res.status < 300 || res.status >= 400 || location === undefined) break;
				if (hops >= MAX_REDIRECTS) throw fail('failed', 'GitHub redirected too many times');
				const next = new URL(location, url);
				if (next.origin === API_ORIGIN && (method === 'GET' || res.status === 307 || res.status === 308)) {
					url = apiUrl(next.pathname + next.search);
					continue;
				}
				if (req.download && method === 'GET') {
					res = await download(next.href, maxBytes);
					break;
				}
				throw fail('failed', `GitHub redirected away from api.github.com (${res.status}); not followed`);
			}
		} catch (err) {
			if (err instanceof HttpError) {
				log.info('github request', {method, outcome: err.code, ms: Date.now() - started});
				const what = err.code === 'timeout' ? 'GitHub did not answer in time' : err.code === 'too-large' ? 'GitHub sent more than this command reads' : 'GitHub could not be reached';
				throw fail('failed', `${what} (${err.code})`);
			}
			throw err;
		}
		log.info('github request', {method, status: res.status, ms: Date.now() - started});
		if (res.status >= 400) throw statusError(res, account, req.path);
		const reply = res;
		return {
			status: reply.status,
			headers: reply.headers,
			text: reply.text(),
			json: <T>() => {
				if (reply.body.length === 0) return undefined as T;
				try {
					return JSON.parse(reply.text()) as T;
				} catch {
					throw fail('failed', 'GitHub sent something that is not JSON');
				}
			},
		};
	}

	return {
		account,
		tokenType: token.type,
		request,
		get: async <T>(path: string, query?: Query) => (await request({path, ...(query && {query})})).json<T>(),
		send: async <T>(method: Exclude<Method, 'GET'>, path: string, json?: unknown) => (await request({method, path, ...(json !== undefined && {json})})).json<T>(),
		async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
			const reply = (await request({method: 'POST', path: '/graphql', json: {query, variables}})).json<{data?: T; errors?: {message?: string}[]}>();
			if (reply.errors?.length) throw fail('failed', `GitHub: ${clip(scrub(reply.errors.map(e => e.message ?? '').join('; ')))}`);
			return reply.data as T;
		},
	};
}
