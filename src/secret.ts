import {inspect} from 'node:util';
import type {Logger} from '../../../src/api.js';

const SHOWN = '[github token]';

// The value sits in a private field: JSON.stringify, util.inspect, template strings and spreading never reach it.
export class Token {
	readonly #value: string;

	constructor(value: string) {
		this.#value = value;
	}

	/** Only the request builder calls this, for the Authorization header to api.github.com. */
	reveal(): string {
		return this.#value;
	}

	/** Classic, fine-grained, OAuth…: from the prefix only, never from the rest of the value. */
	get type(): string {
		const v = this.#value;
		if (v.startsWith('github_pat_')) return 'fine-grained';
		if (v.startsWith('ghp_')) return 'classic';
		if (v.startsWith('gho_')) return 'OAuth';
		if (v.startsWith('ghu_')) return 'GitHub App user';
		if (v.startsWith('ghs_')) return 'GitHub App installation';
		return 'unknown';
	}

	toString(): string {
		return SHOWN;
	}

	toJSON(): string {
		return SHOWN;
	}

	[inspect.custom](): string {
		return `Token(${SHOWN})`;
	}
}

const GITHUB_TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{20,255}|github_pat_[A-Za-z0-9_]{20,255})/g;

const known = new Set<string>();
const withRedactor = new WeakSet<Logger>();

/** Masks the token in the log from now on, and in everything this module prints. */
export function remember(token: Token, log: Logger): void {
	const value = token.reveal();
	if (value.length < 8) return;
	known.add(value);
	if (!withRedactor.has(log)) {
		withRedactor.add(log);
		log.addRedactor(scrub);
	}
}

/** Every token this process has read, and anything shaped like a GitHub token, become [github token]. */
export function scrub(text: string): string {
	let out = text;
	for (const v of known) if (out.includes(v)) out = out.split(v).join(SHOWN);
	return out.replace(GITHUB_TOKEN, SHOWN);
}

type Pattern = {id: string; re: RegExp; entropy?: true};

// The host's link scanner's patterns (src/link/protocol/scan.ts): text with any of these is never sent to GitHub.
const PATTERNS: Pattern[] = [
	{id: 'private key', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/},
	{id: 'AWS access key', re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/},
	{id: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,})/},
	{id: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/},
	{id: 'OpenAI key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/},
	{id: 'xAI key', re: /\bxai-[A-Za-z0-9_-]{20,}/},
	{id: 'Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/},
	{id: 'Slack webhook', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{20,}/},
	{id: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}/},
	{id: 'Stripe live key', re: /\b(?:sk|rk)_live_[0-9A-Za-z]{16,}/},
	{id: 'npm token', re: /\bnpm_[A-Za-z0-9]{36}/},
	{id: 'yena pairing code', re: /\bYD1-[0-9A-Za-z-]{140,}/},
	{id: 'secret assignment', re: /(?:key|secret|token|passw(?:or)?d|auth)[A-Za-z0-9_.-]*["']?\s*[:=]\s*["']?([A-Za-z0-9+/=_-]{20,})/gi, entropy: true},
];

function entropy(s: string): number {
	const counts = new Map<string, number>();
	for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
	let e = 0;
	for (const n of counts.values()) {
		const p = n / s.length;
		e -= p * Math.log2(p);
	}
	return e;
}

/** What kind of secret the text seems to hold, or undefined. */
export function secretIn(text: string): string | undefined {
	for (const v of known) if (text.includes(v)) return 'GitHub token';
	for (const p of PATTERNS) {
		if (p.entropy) {
			p.re.lastIndex = 0;
			for (const m of text.matchAll(p.re)) if (m[1] !== undefined && entropy(m[1]) >= 3.5) return p.id;
		} else if (p.re.test(text)) return p.id;
	}
	return undefined;
}

const MAX_DEPTH = 16;

/** Refuses a request body that carries a secret anywhere in its strings (keys included). */
export function refuseSecrets(value: unknown): void {
	const walk = (v: unknown, depth: number): void => {
		if (typeof v === 'string') {
			const hit = secretIn(v);
			if (hit) throw Object.assign(new Error(`Not sent: the text looks like it holds a secret (${hit}). Take it out; secrets never go to GitHub from yena`), {kind: 'invalid'});
		} else if (depth < MAX_DEPTH && typeof v === 'object' && v !== null) {
			for (const [k, child] of Object.entries(v)) {
				walk(k, depth + 1);
				walk(child, depth + 1);
			}
		}
	};
	walk(value, 0);
}

/** Tests only: forget the tokens of earlier tests. */
export function forgetTokens(): void {
	known.clear();
}
