import type {CommandContext, Subcommand} from '../../../../src/api.js';
import {offset, oneOf} from '../args.js';
import {apiUrl, type Method} from '../client.js';
import {readTextFile} from '../files.js';
import {untrusted} from '../format.js';
import {checkApiPath} from '../guard.js';
import {ACCOUNT_DOCS, ACCOUNT_USAGE, byAssistant, openUser, parse, type Deps} from '../session.js';

const usage = (message: string) => Object.assign(new Error(message), {kind: 'usage'});
const invalid = (message: string) => Object.assign(new Error(message), {kind: 'invalid'});
const PATH = {name: 'path', description: 'An API path such as /repos/owner/name/labels (with ?query if needed)'};
const FIELD = /^([A-Za-z_][A-Za-z0-9_.-]{0,63})=([\s\S]*)$/;
const MAX_FIELDS = 30;

export const apiDocs: Subcommand = {
	name: 'api',
	usage: 'github api <subcommand>',
	description: 'The GitHub REST API for what no command covers',
	args: [{name: 'subcommand', description: 'get, or send (yours only)'}],
	agent: 'confirm',
	notes: ['Endpoints for tokens, keys, secrets, webhooks, access and visibility are never reached; GraphQL neither'],
	subcommands: [
		{
			name: 'get',
			usage: `github api get <path> [--from <n>] ${ACCOUNT_USAGE}`,
			description: 'GET an API path; the JSON comes back formatted',
			args: [PATH],
			options: [{name: '--from', value: '<n>', description: 'The text from this character on'}, ...ACCOUNT_DOCS],
		},
		{
			name: 'send',
			usage: `github api send <method> <path> [--field <key=value>]… [--input <path>] ${ACCOUNT_USAGE}`,
			description: 'POST, PATCH, PUT or DELETE an API path (only you, never an assistant)',
			args: [{name: 'method', description: 'POST, PATCH, PUT or DELETE'}, PATH],
			options: [
				{name: '--field', aliases: ['-f'], value: '<key=value>', description: 'A string field of the JSON body', repeatable: true},
				{name: '--input', value: '<path>', description: 'The JSON body from a file in /workplace, /stage or the temp dir'},
				...ACCOUNT_DOCS,
			],
			agent: 'deny',
		},
	],
};

function target(method: Method, raw: string | undefined): {path: string; query: Record<string, string>} {
	if (raw === undefined) throw usage('Give the API path, e.g. /repos/owner/name');
	const url = apiUrl(raw);
	checkApiPath(method, url.pathname);
	return {path: url.pathname, query: Object.fromEntries(url.searchParams)};
}

export async function runApi(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const [sub, ...rest] = args;
	if (sub === 'get') {
		const p = parse(rest, {'--from': {value: true}}, 'github api get');
		const from = offset(p.one('--from'));
		const {path, query} = target('GET', p.positional[0]);
		const s = await openUser(deps, p);
		const reply = await s.gh.request({path, query});
		let shown = reply.text;
		try {
			shown = JSON.stringify(JSON.parse(reply.text), null, 2);
		} catch {
			// quiet: not JSON: shown as it came.
		}
		return ctx.print(untrusted(`GET ${path.slice(0, 120)} → ${reply.status}`, shown, from));
	}
	if (sub === 'send') {
		if (byAssistant(ctx)) throw invalid('"github api send" is only for you to run in the console, never for an assistant');
		const p = parse(rest, {'--field': {value: true, repeat: true, alias: '-f'}, '--input': {value: true}}, 'github api send');
		if (p.positional[0] === undefined) throw usage('Give the method and path: github api send <method> <path>');
		const method = oneOf(p.positional[0].toUpperCase(), ['POST', 'PATCH', 'PUT', 'DELETE'] as const, 'The method', 'POST');
		const {path, query} = target(method, p.positional[1]);
		const fields = p.all('--field');
		const input = p.one('--input');
		if (fields.length > 0 && input !== undefined) throw usage('Give --field or --input, not both');
		if (fields.length > MAX_FIELDS) throw invalid(`At most ${MAX_FIELDS} fields`);
		let json: unknown;
		if (input !== undefined) {
			try {
				json = JSON.parse(await readTextFile(input, deps.files));
			} catch (err) {
				if (err instanceof SyntaxError) throw invalid('The --input file is not JSON');
				throw err;
			}
		} else if (fields.length > 0) {
			const body: Record<string, string> = {};
			for (const f of fields) {
				const m = FIELD.exec(f);
				if (!m) throw invalid(`A field is key=value: "${f.slice(0, 40)}"`);
				body[m[1]!] = m[2]!;
			}
			json = body;
		}
		const s = await openUser(deps, p);
		const reply = await s.gh.request({method, path, query, ...(json !== undefined && {json})});
		deps.log.info('github action', {op: 'api send', method, account: s.gh.account});
		let shown = reply.text;
		try {
			shown = JSON.stringify(JSON.parse(reply.text), null, 2);
		} catch {
			// quiet: not JSON: shown as it came.
		}
		return ctx.print(untrusted(`${method} ${path.slice(0, 120)} → ${reply.status}`, shown));
	}
	if (sub === undefined) {
		if (ctx.showHelp) return ctx.showHelp(['api']);
		throw usage('Usage: github api <subcommand>. See "github api help"');
	}
	throw usage(`Unknown subcommand "api ${sub.slice(0, 40)}". See "github api help"`);
}
