import type {CommandContext, StyledCell, Subcommand} from '../../../../src/api.js';
import {label, limit, login, number, offset, oneOf, text} from '../args.js';
import {line, span, table} from '../deps/core.js';
import {one, out, untrusted, when} from '../format.js';
import {BODY_DOCS, BODY_SPECS, bodyOf, openRepo, parse, REPO_DOCS, REPO_USAGE, type Deps} from '../session.js';

type User = {login?: string};
type Issue = {
	number: number;
	title?: string;
	state?: string;
	state_reason?: string | null;
	user?: User;
	body?: string | null;
	html_url?: string;
	labels?: ({name?: string} | string)[];
	assignees?: User[];
	comments?: number;
	created_at?: string;
	updated_at?: string;
	pull_request?: unknown;
};
type Comment = {user?: User; body?: string; created_at?: string};

const N = {name: 'number', description: 'The issue number'};
const where = (sub: string) => `github issue ${sub}`;
const usage = (message: string) => Object.assign(new Error(message), {kind: 'usage'});

export const issueDocs: Subcommand = {
	name: 'issue',
	usage: 'github issue <subcommand>',
	description: 'Issues: list, read, open, comment, close',
	args: [{name: 'subcommand', description: 'What to do with issues'}],
	agent: 'confirm',
	subcommands: [
		{
			name: 'list',
			aliases: ['ls'],
			usage: `github issue list [--state <state>] [-l <label>]… [--assignee <user>] [--author <user>] [--limit <n>] ${REPO_USAGE}`,
			description: 'Issues of a repository (pull requests left out)',
			options: [
				{name: '--state', value: '<state>', description: 'open (default), closed or all'},
				{name: '--label', aliases: ['-l'], value: '<label>', description: 'Only with this label', repeatable: true},
				{name: '--assignee', value: '<user>', description: 'Only assigned to this user'},
				{name: '--author', value: '<user>', description: 'Only by this user'},
				{name: '--limit', value: '<n>', description: 'At most this many (1 to 100, default 30)'},
				...REPO_DOCS,
			],
		},
		{
			name: 'view',
			usage: `github issue view <number> [--comments] [--from <n>] ${REPO_USAGE}`,
			description: 'An issue with its text',
			args: [N],
			options: [{name: '--comments', description: 'Also the comments'}, {name: '--from', value: '<n>', description: 'The text from this character on'}, ...REPO_DOCS],
		},
		{
			name: 'create',
			usage: `github issue create <title> [-b <text> | -F <path>] [-l <label>]… [-a <user>]… ${REPO_USAGE}`,
			description: 'Open an issue',
			args: [{name: 'title', description: 'The title (quote it)'}],
			options: [
				...BODY_DOCS,
				{name: '--label', aliases: ['-l'], value: '<label>', description: 'Add this label', repeatable: true},
				{name: '--assignee', aliases: ['-a'], value: '<user>', description: 'Assign this user', repeatable: true},
				...REPO_DOCS,
			],
		},
		{
			name: 'edit',
			usage: `github issue edit <number> [-t <title>] [-b <text> | -F <path>] [--add-label <label>]… [--remove-label <label>]… [--add-assignee <user>]… ${REPO_USAGE}`,
			description: 'Change an issue’s title, text, labels or assignees',
			args: [N],
			options: [
				{name: '--title', aliases: ['-t'], value: '<title>', description: 'A new title'},
				...BODY_DOCS,
				{name: '--add-label', value: '<label>', description: 'Add this label', repeatable: true},
				{name: '--remove-label', value: '<label>', description: 'Remove this label', repeatable: true},
				{name: '--add-assignee', value: '<user>', description: 'Assign this user', repeatable: true},
				...REPO_DOCS,
			],
		},
		{
			name: 'comment',
			usage: `github issue comment <number> [-b <text> | -F <path>] ${REPO_USAGE}`,
			description: 'Comment on an issue',
			args: [N],
			options: [...BODY_DOCS, ...REPO_DOCS],
		},
		{
			name: 'close',
			usage: `github issue close <number> [--reason <reason>] ${REPO_USAGE}`,
			description: 'Close an issue',
			args: [N],
			options: [{name: '--reason', value: '<reason>', description: 'completed (default) or not_planned'}, ...REPO_DOCS],
		},
		{name: 'reopen', usage: `github issue reopen <number> ${REPO_USAGE}`, description: 'Reopen a closed issue', args: [N], options: REPO_DOCS},
	],
};

const labelsOf = (i: Issue) => (i.labels ?? []).map(l => one(typeof l === 'string' ? l : l.name, 40)).filter(Boolean);

async function list(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--state': {value: true}, '--label': {value: true, repeat: true, alias: '-l'}, '--assignee': {value: true}, '--author': {value: true}, '--limit': {value: true}}, where('list'));
	const state = oneOf(p.one('--state'), ['open', 'closed', 'all'] as const, '--state', 'open');
	const n = limit(p.one('--limit'));
	const labels = p.all('--label').map(label);
	const assignee = p.one('--assignee') !== undefined ? login(p.one('--assignee')!) : undefined;
	const author = p.one('--author') !== undefined ? login(p.one('--author')!) : undefined;
	const s = await openRepo(deps, p, where('list'));
	const issues = (
		await s.gh.get<Issue[]>(`${s.base}/issues`, {
			state,
			per_page: Math.min(100, n * 2),
			sort: 'updated',
			...(labels.length && {labels: labels.join(',')}),
			...(assignee && {assignee}),
			...(author && {creator: author}),
		})
	)
		.filter(i => i.pull_request === undefined)
		.slice(0, n);
	if (issues.length === 0) return ctx.print(`No ${state === 'all' ? '' : `${state} `}issues in ${s.repo.owner}/${s.repo.name}`);
	out(ctx, [
		table(
			issues.map(i => [span(`#${i.number}`, {bold: true}), i.state === 'open' ? span('open', {tone: 'ok'}) : span('closed', {tone: 'muted'}), one(i.title, 80), span(labelsOf(i).join(', '), {tone: 'muted'}), one(i.user?.login, 30), when(i.updated_at)]),
			{head: ['Issue', 'State', 'Title', 'Labels', 'Author', 'Updated'], flex: 2},
		),
	]);
}

async function view(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--comments': {}, '--from': {value: true}}, where('view'));
	const n = number(p.positional[0], 'issue number');
	const from = offset(p.one('--from'));
	const s = await openRepo(deps, p, where('view'));
	const i = await s.gh.get<Issue>(`${s.base}/issues/${n}`);
	const b = (t: string) => span(t, {bold: true});
	const rows: StyledCell[][] = [
		[b('Title'), one(i.title, 300)],
		[b('State'), i.state === 'open' ? span('open', {tone: 'ok'}) : span(`closed${i.state_reason ? ` (${one(i.state_reason, 20)})` : ''}`, {tone: 'muted'})],
		[b('Author'), one(i.user?.login, 40)],
	];
	if (labelsOf(i).length) rows.push([b('Labels'), labelsOf(i).join(', ')]);
	if (i.assignees?.length) rows.push([b('Assignees'), i.assignees.map(a => one(a.login, 40)).join(', ')]);
	rows.push([b('Comments'), String(i.comments ?? 0)], [b('Updated'), when(i.updated_at)], [b('URL'), one(i.html_url, 200)]);
	out(ctx, [line(span(`#${i.number}`, {bold: true}), ` ${s.repo.owner}/${s.repo.name}${i.pull_request !== undefined ? ' (a pull request)' : ''}`), table(rows)]);
	ctx.print(untrusted('description', i.body ?? '', from));
	if (!p.has('--comments')) return;
	const comments = await s.gh.get<Comment[]>(`${s.base}/issues/${n}/comments`, {per_page: 50});
	for (const c of comments) ctx.print(untrusted(`comment by ${one(c.user?.login, 40)}, ${when(c.created_at)}`, c.body ?? ''));
	if (comments.length === 0) ctx.print('No comments');
}

async function create(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {...BODY_SPECS, '--label': {value: true, repeat: true, alias: '-l'}, '--assignee': {value: true, repeat: true, alias: '-a'}}, where('create'));
	if (p.positional.length === 0) throw usage('Give the title: github issue create "<title>" …');
	if (p.positional.length > 1) throw usage(`Unexpected "${p.positional[1]!.slice(0, 40)}": quote the title, github issue create "<title>"`);
	const title = text(p.positional[0]!, 'title', 256);
	const labels = p.all('--label').map(label);
	const assignees = p.all('--assignee').map(login);
	const s = await openRepo(deps, p, where('create'));
	const body = await bodyOf(deps, p);
	const made = await s.gh.send<Issue>('POST', `${s.base}/issues`, {title, ...(body !== undefined && {body}), ...(labels.length && {labels}), ...(assignees.length && {assignees})});
	deps.log.info('github action', {op: 'issue create', account: s.gh.account});
	ctx.print(`✓ Issue #${made.number}: ${one(made.html_url, 200)}`);
}

async function edit(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {...BODY_SPECS, '--title': {value: true, alias: '-t'}, '--add-label': {value: true, repeat: true}, '--remove-label': {value: true, repeat: true}, '--add-assignee': {value: true, repeat: true}}, where('edit'));
	const n = number(p.positional[0], 'issue number');
	const title = p.one('--title') !== undefined ? text(p.one('--title')!, 'title', 256) : undefined;
	const add = p.all('--add-label').map(label);
	const remove = p.all('--remove-label').map(label);
	const assignees = p.all('--add-assignee').map(login);
	const s = await openRepo(deps, p, where('edit'));
	const body = await bodyOf(deps, p);
	const patch = {...(title !== undefined && {title}), ...(body !== undefined && {body})};
	if (Object.keys(patch).length === 0 && !add.length && !remove.length && !assignees.length) throw usage('Nothing to change. See "github issue edit help"');
	const done: string[] = [];
	if (Object.keys(patch).length > 0) {
		await s.gh.send('PATCH', `${s.base}/issues/${n}`, patch);
		done.push(Object.keys(patch).join(', '));
	}
	if (add.length) {
		await s.gh.send('POST', `${s.base}/issues/${n}/labels`, {labels: add});
		done.push(`labels ${add.join(', ')} added`);
	}
	for (const l of remove) {
		await s.gh.send('DELETE', `${s.base}/issues/${n}/labels/${encodeURIComponent(l)}`);
		done.push(`label ${l} removed`);
	}
	if (assignees.length) {
		await s.gh.send('POST', `${s.base}/issues/${n}/assignees`, {assignees});
		done.push(`assigned to ${assignees.join(', ')}`);
	}
	deps.log.info('github action', {op: 'issue edit', account: s.gh.account});
	ctx.print(`✓ #${n}: ${done.join('; ')}`);
}

async function comment(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, BODY_SPECS, where('comment'));
	const n = number(p.positional[0], 'issue number');
	const s = await openRepo(deps, p, where('comment'));
	const body = (await bodyOf(deps, p, {required: 'the comment'}))!;
	const made = await s.gh.send<{html_url?: string}>('POST', `${s.base}/issues/${n}/comments`, {body});
	deps.log.info('github action', {op: 'issue comment', account: s.gh.account});
	ctx.print(`✓ Comment on #${n}: ${one(made.html_url, 200)}`);
}

async function close(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--reason': {value: true}}, where('close'));
	const n = number(p.positional[0], 'issue number');
	const reason = oneOf(p.one('--reason'), ['completed', 'not_planned'] as const, '--reason', 'completed');
	const s = await openRepo(deps, p, where('close'));
	await s.gh.send('PATCH', `${s.base}/issues/${n}`, {state: 'closed', state_reason: reason});
	deps.log.info('github action', {op: 'issue close', account: s.gh.account});
	ctx.print(`✓ #${n} closed (${reason.replace('_', ' ')})`);
}

async function reopen(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {}, where('reopen'));
	const n = number(p.positional[0], 'issue number');
	const s = await openRepo(deps, p, where('reopen'));
	await s.gh.send('PATCH', `${s.base}/issues/${n}`, {state: 'open'});
	deps.log.info('github action', {op: 'issue reopen', account: s.gh.account});
	ctx.print(`✓ #${n} reopened`);
}

export async function runIssue(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const [sub, ...rest] = args;
	switch (sub) {
		case 'list':
		case 'ls':
			return list(rest, ctx, deps);
		case 'view':
			return view(rest, ctx, deps);
		case 'create':
			return create(rest, ctx, deps);
		case 'edit':
			return edit(rest, ctx, deps);
		case 'comment':
			return comment(rest, ctx, deps);
		case 'close':
			return close(rest, ctx, deps);
		case 'reopen':
			return reopen(rest, ctx, deps);
		case undefined:
			if (ctx.showHelp) return ctx.showHelp(['issue']);
			throw usage('Usage: github issue <subcommand>. See "github issue help"');
		default:
			throw usage(`Unknown subcommand "issue ${sub.slice(0, 40)}". See "github issue help"`);
	}
}
