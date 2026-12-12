export type OptionSpec = {value?: true; repeat?: true; alias?: string};
export type Specs = Record<string, OptionSpec>;

export type Parsed = {
	positional: string[];
	flags: Set<string>;
	values: Map<string, string[]>;
	one(name: string): string | undefined;
	all(name: string): string[];
	has(name: string): boolean;
};

const usage = (message: string) => Object.assign(new Error(message), {kind: 'usage'});
const invalid = (message: string) => Object.assign(new Error(message), {kind: 'invalid'});
const clip = (s: string) => s.slice(0, 64);

/** Options anywhere on the line (`--name value` or `--name=value`); every other word is positional. */
export function parseArgs(args: readonly string[], specs: Specs, where: string): Parsed {
	const byAlias = new Map<string, string>();
	for (const [name, spec] of Object.entries(specs)) if (spec.alias) byAlias.set(spec.alias, name);
	const positional: string[] = [];
	const flags = new Set<string>();
	const values = new Map<string, string[]>();
	for (let i = 0; i < args.length; i++) {
		const word = args[i]!;
		if (word === '--') {
			positional.push(...args.slice(i + 1));
			break;
		}
		if (!word.startsWith('-') || word === '-' || /^-\d/.test(word)) {
			positional.push(word);
			continue;
		}
		const eq = word.startsWith('--') ? word.indexOf('=') : -1;
		const given = eq > 0 ? word.slice(0, eq) : word;
		const name = byAlias.get(given) ?? given;
		const spec = specs[name];
		if (!spec) throw usage(`Unknown option "${clip(given)}". See "${where} help"`);
		if (!spec.value) {
			if (eq > 0) throw usage(`${name} takes no value`);
			flags.add(name);
			continue;
		}
		const value = eq > 0 ? word.slice(eq + 1) : args[++i];
		if (value === undefined) throw usage(`${name} needs a value`);
		const list = values.get(name) ?? [];
		if (list.length > 0 && !spec.repeat) throw usage(`${name} is given twice`);
		list.push(value);
		values.set(name, list);
	}
	return {
		positional,
		flags,
		values,
		one: name => values.get(name)?.[0],
		all: name => values.get(name) ?? [],
		has: name => flags.has(name),
	};
}

export function number(text: string | undefined, what: string): number {
	if (text === undefined) throw usage(`Give the ${what}`);
	if (!/^[1-9]\d{0,9}$/.test(text)) throw invalid(`Not a ${what}: "${clip(text)}"`);
	return Number(text);
}

export function limit(text: string | undefined, fallback = 30, max = 100): number {
	if (text === undefined) return fallback;
	const n = Number(text);
	if (!/^\d+$/.test(text) || n < 1 || n > max) throw invalid(`--limit is 1 to ${max}`);
	return n;
}

export function offset(text: string | undefined): number {
	if (text === undefined) return 0;
	if (!/^\d{1,9}$/.test(text)) throw invalid('--from is a character offset (0 or more)');
	return Number(text);
}

export function oneOf<T extends string>(text: string | undefined, allowed: readonly T[], what: string, fallback: T): T {
	if (text === undefined) return fallback;
	if (!(allowed as readonly string[]).includes(text)) throw invalid(`${what} is one of: ${allowed.join(', ')}`);
	return text as T;
}

const CONTROL = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]');

/** Text for GitHub: no control characters but newlines and tabs, within a length. */
export function text(value: string, what: string, max: number): string {
	if (value.length === 0) throw invalid(`The ${what} is empty`);
	if (value.length > max) throw invalid(`The ${what} is longer than ${max} characters`);
	if (CONTROL.test(value)) throw invalid(`The ${what} has a control character`);
	return value;
}

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;

export function login(value: string): string {
	if (!LOGIN.test(value)) throw invalid(`Not a GitHub login: "${clip(value)}"`);
	return value;
}

export function label(value: string): string {
	return text(value, 'label', 100).replace(/[\r\n\t]/g, ' ');
}

/** A branch or tag name as git allows it, for a path segment of the API. */
export function ref(value: string, what = 'branch'): string {
	if (value.length === 0 || value.length > 255 || /[\s~^:?*[\\]|\.\.|@\{|\/\/|^[/.-]|[/.]$|\.lock$/.test(value) || CONTROL.test(value)) {
		throw invalid(`Not a ${what} name: "${clip(value)}"`);
	}
	return value;
}

export const encodeRef = (value: string): string => value.split('/').map(encodeURIComponent).join('/');
