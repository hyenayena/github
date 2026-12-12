import type {CommandContext, StyledCell, Subcommand} from '../../../../src/api.js';
import {usableAccounts} from '../auth.js';
import {line, span, table} from '../deps/core.js';
import {one, out} from '../format.js';
import {ACCOUNT_DOCS, ACCOUNT_USAGE, openUser, parse, type Deps} from '../session.js';

// Scopes of a classic token that reach far beyond pull requests and issues.
const RISKY = ['delete_repo', 'admin:org', 'admin:public_key', 'admin:repo_hook', 'admin:org_hook', 'admin:gpg_key', 'admin:ssh_signing_key', 'admin:enterprise', 'site_admin', 'user', 'write:packages', 'delete:packages', 'codespace', 'admin:packages'];

export const authDocs: Subcommand = {
	name: 'auth',
	usage: `github auth ${ACCOUNT_USAGE}`,
	description: 'Who the token signs in as, its kind, scopes, expiry and rate limit',
	options: ACCOUNT_DOCS,
	notes: ['Never shows the token; a fine-grained token limited to the repositories you need is the safest'],
	agent: 'confirm',
};

export const accountsDocs: Subcommand = {
	name: 'accounts',
	usage: 'github accounts',
	description: 'The GitHub accounts this module may use',
	notes: ['Which ones is your decision: account grant github github --account <name>'],
	agent: 'confirm',
};

export async function runAuth(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {}, 'github auth');
	const s = await openUser(deps, p);
	const reply = await s.gh.request({path: '/user'});
	const user = reply.json<{login?: string; name?: string | null; type?: string}>();
	const h = reply.headers;
	const scopes = (h['x-oauth-scopes'] ?? '')
		.split(',')
		.map(x => x.trim())
		.filter(Boolean);
	const b = (t: string) => span(t, {bold: true});
	const rows: StyledCell[][] = [
		[b('Account'), s.gh.account],
		[b('Signed in as'), `${one(user.login, 40)}${user.name ? ` (${one(user.name, 80)})` : ''}`],
		[b('Token'), s.gh.tokenType],
		[b('Scopes'), h['x-oauth-scopes'] === undefined ? span('fine-grained: per repository, see its settings on GitHub', {tone: 'muted'}) : scopes.length ? scopes.map(x => one(x, 40)).join(', ') : span('none', {tone: 'muted'})],
		[b('Expires'), h['github-authentication-token-expiration'] ? one(h['github-authentication-token-expiration'], 40) : span('never or unknown', {tone: 'warn'})],
		[b('Rate limit'), `${one(h['x-ratelimit-remaining'], 10)} of ${one(h['x-ratelimit-limit'], 10)} left`],
	];
	const blocks = [table(rows)];
	const wide = scopes.filter(x => RISKY.includes(x));
	if (wide.length) blocks.push(line(span(`! The token has wide scopes (${wide.join(', ')}). A fine-grained token for the repositories you need is safer.`, {tone: 'warn'})));
	out(ctx, blocks);
}

export async function runAccounts(_args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const accounts = await usableAccounts(deps.credentials);
	if (accounts.length === 0) return ctx.print('No GitHub account with a token that this module may use. See: account list github; account grants');
	out(ctx, [table(accounts.map(a => [span(a.name, {bold: true}), one(a.fields['login'] ?? '', 40), span(one(a.fields['email'] ?? '', 80), {tone: 'muted'})]), {head: ['Account', 'Login', 'Email']})]);
}
