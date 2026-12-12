import type {CommandContext, Credentials, Logger, OptionDoc} from '../../../src/api.js';
import {parseArgs, text, type Parsed, type Specs} from './args.js';
import {signIn, type Signed} from './auth.js';
import {createGitHub, type GitHub} from './client.js';
import type {HttpClient} from './deps/http.js';
import {readTextFile, type FileRules} from './files.js';
import {parseRepo, readCheckout, type Checkout, type Git, type Repo} from './git.js';

export type Deps = {
	credentials?: Credentials;
	log: Logger;
	http: () => HttpClient;
	git: Git;
	files: FileRules;
};

export type Session = {gh: GitHub; repo: Repo; checkout?: Checkout; base: string};
export type UserSession = {gh: GitHub; checkout?: Checkout};

export const COMMON: Specs = {
	'--repo': {value: true, alias: '-R'},
	'--dir': {value: true},
	'--account': {value: true},
};

export const REPO_USAGE = '[-R <repo> | --dir <path>] [--account <name>]';
export const ACCOUNT_USAGE = '[--account <name>]';

export const REPO_DOCS: OptionDoc[] = [
	{name: '--repo', aliases: ['-R'], value: '<repo>', description: 'The repository on GitHub, as owner/name'},
	{name: '--dir', value: '<path>', description: 'A checkout: its origin remote, branch and yena account (absolute path)'},
	{name: '--account', value: '<name>', description: 'The GitHub account to act as (default: the checkout’s, or the only one)'},
];
export const ACCOUNT_DOCS: OptionDoc[] = [REPO_DOCS[2]!];

export const BODY_SPECS: Specs = {'--body': {value: true, alias: '-b'}, '--body-file': {value: true, alias: '-F'}};
export const BODY_DOCS: OptionDoc[] = [
	{name: '--body', aliases: ['-b'], value: '<text>', description: 'The text (quote it)'},
	{name: '--body-file', aliases: ['-F'], value: '<path>', description: 'The text from a file in /workplace, /stage or the temp dir (up to 64 KiB)'},
];

export const MAX_BODY = 65_536;

const usage = (message: string) => Object.assign(new Error(message), {kind: 'usage'});

export function parse(args: readonly string[], specs: Specs, where: string): Parsed {
	return parseArgs(args, {...COMMON, ...specs}, where);
}

async function checkoutOf(deps: Deps, p: Parsed): Promise<Checkout | undefined> {
	const dir = p.one('--dir');
	return dir === undefined ? undefined : readCheckout(deps.git, dir);
}

function client(deps: Deps, signed: Signed): GitHub {
	return createGitHub({http: deps.http(), token: signed.token, account: signed.account, log: deps.log});
}

/** For commands on one repository: which one, and the account to act as. */
export async function openRepo(deps: Deps, p: Parsed, where: string): Promise<Session> {
	const checkout = await checkoutOf(deps, p);
	const named = p.one('--repo');
	let repo: Repo;
	if (named !== undefined) repo = parseRepo(named);
	else if (checkout?.repo) repo = checkout.repo;
	else if (checkout) throw usage(`${checkout.root.slice(0, 200)} has no github.com remote "origin"; name the repository with -R <owner/name>`);
	else throw usage(`Name the repository: ${where} … -R <owner/name>, or --dir <checkout>`);
	const signed = await signIn(deps.credentials, deps.log, {...(p.one('--account') && {named: p.one('--account')}), ...(checkout?.account && {bound: checkout.account})});
	return {gh: client(deps, signed), repo, ...(checkout && {checkout}), base: `/repos/${repo.owner}/${repo.name}`};
}

/** For commands that are not about one repository. */
export async function openUser(deps: Deps, p: Parsed): Promise<UserSession> {
	const checkout = await checkoutOf(deps, p);
	const signed = await signIn(deps.credentials, deps.log, {...(p.one('--account') && {named: p.one('--account')}), ...(checkout?.account && {bound: checkout.account})});
	return {gh: client(deps, signed), ...(checkout && {checkout})};
}

/** --body or --body-file; undefined when neither is given (an error when `required`). */
export async function bodyOf(deps: Deps, p: Parsed, opts: {required?: string; flag?: string; fileFlag?: string} = {}): Promise<string | undefined> {
	const flag = opts.flag ?? '--body';
	const fileFlag = opts.fileFlag ?? '--body-file';
	const inline = p.one(flag);
	const file = p.one(fileFlag);
	if (inline !== undefined && file !== undefined) throw usage(`Give ${flag} or ${fileFlag}, not both`);
	if (file !== undefined) return text(await readTextFile(file, deps.files), 'text', MAX_BODY);
	if (inline !== undefined) return text(inline, 'text', MAX_BODY);
	if (opts.required) throw usage(`Give the text: ${flag} "<text>" or ${fileFlag} <path> (${opts.required})`);
	return undefined;
}

export const byAssistant = (ctx: CommandContext): boolean => ctx.signal !== undefined && ctx.origin !== 'ui';
