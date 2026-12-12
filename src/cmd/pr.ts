import type {CommandContext, StyledCell, StyledSpan, Subcommand} from '../../../../src/api.js';
import {encodeRef, label, limit, login, number, offset, oneOf, ref, text} from '../args.js';
import {line, span, table} from '../deps/core.js';
import {one, out, plural, untrusted, when} from '../format.js';
import {BODY_DOCS, BODY_SPECS, bodyOf, openRepo, parse, REPO_DOCS, REPO_USAGE, type Deps, type Session} from '../session.js';

type User = {login?: string};
type Ref = {ref?: string; sha?: string; repo?: {full_name?: string} | null};
type Pull = {
	number: number;
	title?: string;
	state?: string;
	draft?: boolean;
	merged?: boolean;
	merged_at?: string | null;
	mergeable?: boolean | null;
	mergeable_state?: string;
	user?: User;
	head: Ref;
	base: Ref;
	body?: string | null;
	html_url?: string;
	node_id?: string;
	created_at?: string;
	updated_at?: string;
	additions?: number;
	deletions?: number;
	changed_files?: number;
	commits?: number;
	labels?: {name?: string}[];
	requested_reviewers?: User[];
	assignees?: User[];
};
type Comment = {user?: User; body?: string; created_at?: string};
type Review = {user?: User; state?: string; body?: string; submitted_at?: string};
type FileChange = {filename?: string; status?: string; additions?: number; deletions?: number};
type CheckRun = {name?: string; status?: string; conclusion?: string | null; html_url?: string};
type Status = {context?: string; state?: string; description?: string | null};

const N = {name: 'number', description: 'The pull request number'};
const where = (sub: string) => `github pr ${sub}`;

export const prDocs: Subcommand = {
	name: 'pr',
	usage: 'github pr <subcommand>',
	description: 'Pull requests: list, read, open, review, merge',
	args: [{name: 'subcommand', description: 'What to do with pull requests'}],
	agent: 'confirm',
	subcommands: [
		{
			name: 'list',
			aliases: ['ls'],
			usage: `github pr list [--state <state>] [--base <branch>] [--head <branch>] [--author <user>] [--limit <n>] ${REPO_USAGE}`,
			description: 'Pull requests of a repository',
			options: [
				{name: '--state', value: '<state>', description: 'open (default), closed, merged or all'},
				{name: '--base', value: '<branch>', description: 'Only into this branch'},
				{name: '--head', value: '<branch>', description: 'Only from this branch (of the same owner)'},
				{name: '--author', value: '<user>', description: 'Only by this user'},
				{name: '--limit', value: '<n>', description: 'At most this many (1 to 100, default 30)'},
				...REPO_DOCS,
			],
		},
		{
			name: 'view',
			usage: `github pr view <number> [--comments] [--from <n>] ${REPO_USAGE}`,
			description: 'A pull request: state, branches, checks summary, text',
			args: [N],
			options: [{name: '--comments', description: 'Also the comments and reviews'}, {name: '--from', value: '<n>', description: 'The text from this character on'}, ...REPO_DOCS],
		},
		{
			name: 'diff',
			usage: `github pr diff <number> [--stat] [--from <n>] ${REPO_USAGE}`,
			description: 'The changes of a pull request',
			args: [N],
			options: [{name: '--stat', description: 'Only the changed files with their line counts'}, {name: '--from', value: '<n>', description: 'The diff from this character on'}, ...REPO_DOCS],
		},
		{
			name: 'checks',
			usage: `github pr checks <number> ${REPO_USAGE}`,
			description: 'CI checks and statuses of the pull request’s head',
			args: [N],
			options: REPO_DOCS,
		},
		{
			name: 'create',
			usage: `github pr create <title> [-b <text> | -F <path>] [--base <branch>] [--head <branch>] [--draft] [-r <user>]… [-l <label>]… [-a <user>]… ${REPO_USAGE}`,
			description: 'Open a pull request',
			args: [{name: 'title', description: 'The title (quote it)'}],
			options: [
				...BODY_DOCS,
				{name: '--base', value: '<branch>', description: 'Into this branch (default: the repository’s default branch)'},
				{name: '--head', value: '<branch>', description: 'From this branch, or owner:branch for a fork (default: the checkout’s branch)'},
				{name: '--draft', description: 'Open it as a draft'},
				{name: '--reviewer', aliases: ['-r'], value: '<user>', description: 'Ask this user for a review', repeatable: true},
				{name: '--label', aliases: ['-l'], value: '<label>', description: 'Add this label', repeatable: true},
				{name: '--assignee', aliases: ['-a'], value: '<user>', description: 'Assign this user', repeatable: true},
				...REPO_DOCS,
			],
			notes: ['Push the branch first (git push); GitHub opens a pull request only from a branch it has'],
		},
		{
			name: 'edit',
			usage: `github pr edit <number> [-t <title>] [-b <text> | -F <path>] [--base <branch>] [--add-label <label>]… [--remove-label <label>]… [--add-reviewer <user>]… ${REPO_USAGE}`,
			description: 'Change a pull request’s title, text, base, labels or reviewers',
			args: [N],
			options: [
				{name: '--title', aliases: ['-t'], value: '<title>', description: 'A new title'},
				...BODY_DOCS,
				{name: '--base', value: '<branch>', description: 'A new base branch'},
				{name: '--add-label', value: '<label>', description: 'Add this label', repeatable: true},
				{name: '--remove-label', value: '<label>', description: 'Remove this label', repeatable: true},
				{name: '--add-reviewer', value: '<user>', description: 'Ask this user for a review', repeatable: true},
				...REPO_DOCS,
			],
		},
		{
			name: 'comment',
			usage: `github pr comment <number> [-b <text> | -F <path>] ${REPO_USAGE}`,
			description: 'Comment on a pull request',
			args: [N],
			options: [...BODY_DOCS, ...REPO_DOCS],
		},
		{
			name: 'review',
			usage: `github pr review <number> [--approve | --request-changes | --comment] [-b <text> | -F <path>] ${REPO_USAGE}`,
			description: 'Approve, request changes or leave a review comment (give one)',
			args: [N],
			options: [
				{name: '--approve', description: 'Approve it'},
				{name: '--request-changes', description: 'Ask for changes (needs a text)'},
				{name: '--comment', description: 'A review comment only (needs a text)'},
				...BODY_DOCS,
				...REPO_DOCS,
			],
		},
		{
			name: 'merge',
			usage: `github pr merge <number> [--merge | --squash | --rebase] [--subject <text>] [--delete-branch] ${REPO_USAGE}`,
			description: 'Merge a pull request (only the head that was checked)',
			args: [N],
			options: [
				{name: '--merge', description: 'A merge commit (default)'},
				{name: '--squash', description: 'Squash into one commit'},
				{name: '--rebase', description: 'Rebase the commits'},
				{name: '--subject', value: '<text>', description: 'The commit title'},
				{name: '--delete-branch', description: 'Then delete the head branch (same repository only)'},
				...REPO_DOCS,
			],
		},
		{name: 'close', usage: `github pr close <number> ${REPO_USAGE}`, description: 'Close a pull request without merging', args: [N], options: REPO_DOCS},
		{name: 'reopen', usage: `github pr reopen <number> ${REPO_USAGE}`, description: 'Reopen a closed pull request', args: [N], options: REPO_DOCS},
		{name: 'ready', usage: `github pr ready <number> ${REPO_USAGE}`, description: 'Mark a draft ready for review', args: [N], options: REPO_DOCS},
	],
};

const names = (users: User[] | undefined) => (users ?? []).map(u => one(u.login, 40)).filter(Boolean).join(', ');

function stateOf(p: Pull): StyledSpan {
	if (p.merged || p.merged_at) return span('merged', {tone: 'accent'});
	if (p.state === 'closed') return span('closed', {tone: 'muted'});
	if (p.draft) return span('draft', {tone: 'muted'});
	return span('open', {tone: 'ok'});
}

async function list(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--state': {value: true}, '--base': {value: true}, '--head': {value: true}, '--author': {value: true}, '--limit': {value: true}}, where('list'));
	const state = oneOf(p.one('--state'), ['open', 'closed', 'merged', 'all'] as const, '--state', 'open');
	const n = limit(p.one('--limit'));
	const author = p.one('--author');
	if (author !== undefined) login(author);
	const s = await openRepo(deps, p, where('list'));
	const head = p.one('--head');
	const base = p.one('--base');
	let pulls = await s.gh.get<Pull[]>(`${s.base}/pulls`, {
		state: state === 'merged' ? 'closed' : state,
		per_page: author || state === 'merged' ? 100 : n,
		sort: 'updated',
		direction: 'desc',
		...(head !== undefined && {head: `${s.repo.owner}:${ref(head)}`}),
		...(base !== undefined && {base: ref(base)}),
	});
	if (state === 'merged') pulls = pulls.filter(x => x.merged_at);
	if (author !== undefined) pulls = pulls.filter(x => x.user?.login?.toLowerCase() === author.toLowerCase());
	pulls = pulls.slice(0, n);
	if (pulls.length === 0) return ctx.print(`No ${state === 'all' ? '' : `${state} `}pull requests in ${s.repo.owner}/${s.repo.name}`);
	out(ctx, [
		table(
			pulls.map(x => [span(`#${x.number}`, {bold: true}), stateOf(x), one(x.title, 80), span(`${one(x.head.ref, 40)} → ${one(x.base.ref, 30)}`, {tone: 'muted'}), one(x.user?.login, 30), when(x.updated_at)]),
			{head: ['PR', 'State', 'Title', 'Branches', 'Author', 'Updated'], flex: 2},
		),
	]);
}

async function pull(s: Session, n: number): Promise<Pull> {
	return s.gh.get<Pull>(`${s.base}/pulls/${n}`);
}

async function view(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--comments': {}, '--from': {value: true}}, where('view'));
	const n = number(p.positional[0], 'pull request number');
	const from = offset(p.one('--from'));
	const s = await openRepo(deps, p, where('view'));
	const x = await pull(s, n);
	const label = (t: string) => span(t, {bold: true});
	const rows: StyledCell[][] = [
		[label('Title'), one(x.title, 300)],
		[label('State'), [stateOf(x), x.mergeable_state && x.state === 'open' ? span(` (${one(x.mergeable_state, 20)})`, {tone: 'muted'}) : '']],
		[label('Author'), one(x.user?.login, 40)],
		[label('Branches'), `${one(x.head.repo?.full_name ?? '', 80)}:${one(x.head.ref, 80)} → ${one(x.base.ref, 80)}`],
		[label('Head'), one(x.head.sha?.slice(0, 12), 12)],
		[label('Changes'), `${plural(x.commits ?? 0, 'commit')}, ${plural(x.changed_files ?? 0, 'file')}, +${x.additions ?? 0} −${x.deletions ?? 0}`],
	];
	if (x.labels?.length) rows.push([label('Labels'), x.labels.map(l => one(l.name, 40)).join(', ')]);
	if (x.requested_reviewers?.length) rows.push([label('Reviewers'), names(x.requested_reviewers)]);
	if (x.assignees?.length) rows.push([label('Assignees'), names(x.assignees)]);
	rows.push([label('Updated'), when(x.updated_at)], [label('URL'), one(x.html_url, 200)]);
	out(ctx, [line(span(`#${x.number}`, {bold: true}), ` ${s.repo.owner}/${s.repo.name}`), table(rows)]);
	ctx.print(untrusted('description', x.body ?? '', from));
	if (!p.has('--comments')) return;
	const [comments, reviews] = await Promise.all([
		s.gh.get<Comment[]>(`${s.base}/issues/${n}/comments`, {per_page: 50}),
		s.gh.get<Review[]>(`${s.base}/pulls/${n}/reviews`, {per_page: 50}),
	]);
	for (const r of reviews) if (r.state !== 'COMMENTED' || r.body) ctx.print(untrusted(`review by ${one(r.user?.login, 40)}: ${one(r.state, 20).toLowerCase()}, ${when(r.submitted_at)}`, r.body ?? ''));
	for (const c of comments) ctx.print(untrusted(`comment by ${one(c.user?.login, 40)}, ${when(c.created_at)}`, c.body ?? ''));
	if (comments.length === 0 && reviews.length === 0) ctx.print('No comments or reviews');
}

async function diff(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--stat': {}, '--from': {value: true}}, where('diff'));
	const n = number(p.positional[0], 'pull request number');
	const from = offset(p.one('--from'));
	const s = await openRepo(deps, p, where('diff'));
	if (p.has('--stat')) {
		const files = await s.gh.get<FileChange[]>(`${s.base}/pulls/${n}/files`, {per_page: 100});
		if (files.length === 0) return ctx.print('No changed files');
		return out(ctx, [table(files.map(f => [one(f.filename, 160), span(one(f.status, 12), {tone: 'muted'}), span(`+${f.additions ?? 0}`, {tone: 'ok'}), span(`−${f.deletions ?? 0}`, {tone: 'error'})]))]);
	}
	const reply = await s.gh.request({path: `${s.base}/pulls/${n}`, accept: 'application/vnd.github.diff'});
	ctx.print(reply.text === '' ? 'No changes' : untrusted(`diff of #${n}`, reply.text, from));
}

export async function checksOf(s: Session, sha: string): Promise<StyledCell[][]> {
	const [runs, status] = await Promise.all([
		s.gh.get<{check_runs?: CheckRun[]}>(`${s.base}/commits/${encodeURIComponent(sha)}/check-runs`, {per_page: 100}),
		s.gh.get<{statuses?: Status[]}>(`${s.base}/commits/${encodeURIComponent(sha)}/status`),
	]);
	const tone = (v: string | null | undefined) => (v === 'success' ? 'ok' : v === 'failure' || v === 'error' || v === 'timed_out' || v === 'cancelled' ? 'error' : 'warn');
	const rows: StyledCell[][] = [];
	for (const r of runs.check_runs ?? []) {
		const result = r.status === 'completed' ? (r.conclusion ?? 'unknown') : (r.status ?? 'unknown');
		rows.push([one(r.name, 80), span(one(result, 20), {tone: r.status === 'completed' ? tone(r.conclusion) : 'warn'}), span(one(r.html_url, 120), {tone: 'muted'})]);
	}
	for (const st of status.statuses ?? []) rows.push([one(st.context, 80), span(one(st.state, 20), {tone: tone(st.state)}), span(one(st.description, 120), {tone: 'muted'})]);
	return rows;
}

async function checks(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {}, where('checks'));
	const n = number(p.positional[0], 'pull request number');
	const s = await openRepo(deps, p, where('checks'));
	const x = await pull(s, n);
	if (!x.head.sha) throw new Error('GitHub sent no head commit for the pull request');
	const rows = await checksOf(s, x.head.sha);
	if (rows.length === 0) return ctx.print(`No checks on ${x.head.sha.slice(0, 12)}`);
	out(ctx, [line(`Checks of #${n} at ${x.head.sha.slice(0, 12)}`), table(rows)]);
}

async function people(s: Session, n: number, p: {reviewers: string[]; labels: string[]; assignees: string[]}): Promise<string[]> {
	const done: string[] = [];
	if (p.reviewers.length) {
		await s.gh.send('POST', `${s.base}/pulls/${n}/requested_reviewers`, {reviewers: p.reviewers});
		done.push(`review asked of ${p.reviewers.join(', ')}`);
	}
	if (p.labels.length) {
		await s.gh.send('POST', `${s.base}/issues/${n}/labels`, {labels: p.labels});
		done.push(`labels ${p.labels.join(', ')}`);
	}
	if (p.assignees.length) {
		await s.gh.send('POST', `${s.base}/issues/${n}/assignees`, {assignees: p.assignees});
		done.push(`assigned to ${p.assignees.join(', ')}`);
	}
	return done;
}

async function create(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(
		args,
		{...BODY_SPECS, '--base': {value: true}, '--head': {value: true}, '--draft': {}, '--reviewer': {value: true, repeat: true, alias: '-r'}, '--label': {value: true, repeat: true, alias: '-l'}, '--assignee': {value: true, repeat: true, alias: '-a'}},
		where('create'),
	);
	if (p.positional.length === 0) throw Object.assign(new Error('Give the title: github pr create "<title>" …'), {kind: 'usage'});
	if (p.positional.length > 1) throw Object.assign(new Error(`Unexpected "${p.positional[1]!.slice(0, 40)}": quote the title, github pr create "<title>"`), {kind: 'usage'});
	const title = text(p.positional[0]!, 'title', 256);
	const extra = {reviewers: p.all('--reviewer').map(login), labels: p.all('--label').map(label), assignees: p.all('--assignee').map(login)};
	const s = await openRepo(deps, p, where('create'));
	const body = await bodyOf(deps, p);
	const headArg = p.one('--head');
	let head: string;
	if (headArg !== undefined) {
		const [owner, branch] = headArg.includes(':') ? headArg.split(':', 2) : [undefined, headArg];
		head = owner !== undefined ? `${login(owner)}:${ref(branch!)}` : ref(branch!);
	} else if (s.checkout?.branch) head = ref(s.checkout.branch);
	else throw Object.assign(new Error('Give the branch: --head <branch>, or --dir <checkout> on that branch'), {kind: 'usage'});
	const base = p.one('--base') !== undefined ? ref(p.one('--base')!) : ((await s.gh.get<{default_branch?: string}>(s.base)).default_branch ?? 'main');
	if (head === base) throw Object.assign(new Error(`The head branch is the base branch (${base}); push your work to another branch`), {kind: 'invalid'});
	const made = await s.gh.send<Pull>('POST', `${s.base}/pulls`, {title, head, base, ...(body !== undefined && {body}), ...(p.has('--draft') && {draft: true})});
	deps.log.info('github action', {op: 'pr create', account: s.gh.account});
	const done = await people(s, made.number, extra).catch((err: Error) => [`but: ${err.message}`]);
	ctx.print(`✓ Pull request #${made.number}${p.has('--draft') ? ' (draft)' : ''}: ${one(made.html_url, 200)}${done.length ? `\n  ${done.join('; ')}` : ''}`);
}

async function edit(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(
		args,
		{...BODY_SPECS, '--title': {value: true, alias: '-t'}, '--base': {value: true}, '--add-label': {value: true, repeat: true}, '--remove-label': {value: true, repeat: true}, '--add-reviewer': {value: true, repeat: true}},
		where('edit'),
	);
	const n = number(p.positional[0], 'pull request number');
	const title = p.one('--title') !== undefined ? text(p.one('--title')!, 'title', 256) : undefined;
	const base = p.one('--base') !== undefined ? ref(p.one('--base')!) : undefined;
	const extra = {reviewers: p.all('--add-reviewer').map(login), labels: p.all('--add-label').map(label), assignees: [] as string[]};
	const remove = p.all('--remove-label').map(label);
	const s = await openRepo(deps, p, where('edit'));
	const body = await bodyOf(deps, p);
	const patch = {...(title !== undefined && {title}), ...(body !== undefined && {body}), ...(base !== undefined && {base})};
	if (Object.keys(patch).length === 0 && !extra.reviewers.length && !extra.labels.length && !extra.assignees.length && !remove.length) {
		throw Object.assign(new Error('Nothing to change. See "github pr edit help"'), {kind: 'usage'});
	}
	const done: string[] = [];
	if (Object.keys(patch).length > 0) {
		await s.gh.send('PATCH', `${s.base}/pulls/${n}`, patch);
		done.push(Object.keys(patch).join(', '));
	}
	for (const l of remove) {
		await s.gh.send('DELETE', `${s.base}/issues/${n}/labels/${encodeURIComponent(l)}`);
		done.push(`label ${l} removed`);
	}
	done.push(...(await people(s, n, extra)));
	deps.log.info('github action', {op: 'pr edit', account: s.gh.account});
	ctx.print(`✓ #${n}: ${done.join('; ')}`);
}

async function comment(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, BODY_SPECS, where('comment'));
	const n = number(p.positional[0], 'pull request number');
	const s = await openRepo(deps, p, where('comment'));
	const body = (await bodyOf(deps, p, {required: 'the comment'}))!;
	const made = await s.gh.send<{html_url?: string}>('POST', `${s.base}/issues/${n}/comments`, {body});
	deps.log.info('github action', {op: 'pr comment', account: s.gh.account});
	ctx.print(`✓ Comment on #${n}: ${one(made.html_url, 200)}`);
}

async function review(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {...BODY_SPECS, '--approve': {}, '--request-changes': {}, '--comment': {}}, where('review'));
	const n = number(p.positional[0], 'pull request number');
	const picked = (['--approve', '--request-changes', '--comment'] as const).filter(f => p.has(f));
	if (picked.length !== 1) throw Object.assign(new Error('Give one of --approve, --request-changes or --comment'), {kind: 'usage'});
	const event = picked[0] === '--approve' ? 'APPROVE' : picked[0] === '--request-changes' ? 'REQUEST_CHANGES' : 'COMMENT';
	const s = await openRepo(deps, p, where('review'));
	const body = await bodyOf(deps, p, event === 'APPROVE' ? {} : {required: 'the review'});
	await s.gh.send('POST', `${s.base}/pulls/${n}/reviews`, {event, ...(body !== undefined && {body})});
	deps.log.info('github action', {op: 'pr review', account: s.gh.account});
	ctx.print(`✓ #${n}: ${event === 'APPROVE' ? 'approved' : event === 'REQUEST_CHANGES' ? 'changes requested' : 'review comment left'}`);
}

async function merge(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--merge': {}, '--squash': {}, '--rebase': {}, '--subject': {value: true}, '--delete-branch': {}}, where('merge'));
	const n = number(p.positional[0], 'pull request number');
	const methods = (['--merge', '--squash', '--rebase'] as const).filter(f => p.has(f));
	if (methods.length > 1) throw Object.assign(new Error('Give one of --merge, --squash or --rebase'), {kind: 'usage'});
	const method = (methods[0] ?? '--merge').slice(2);
	const subject = p.one('--subject') !== undefined ? text(p.one('--subject')!, 'subject', 256) : undefined;
	const s = await openRepo(deps, p, where('merge'));
	const x = await pull(s, n);
	if (x.merged) return ctx.print(`#${n} is already merged`);
	if (x.state !== 'open') throw Object.assign(new Error(`#${n} is closed; reopen it first`), {kind: 'invalid'});
	if (x.draft) throw Object.assign(new Error(`#${n} is a draft; mark it ready first: github pr ready ${n}`), {kind: 'invalid'});
	// The sha pins the merge to the head read above: a push in between makes GitHub refuse instead of merging unseen commits.
	await s.gh.send('PUT', `${s.base}/pulls/${n}/merge`, {merge_method: method, sha: x.head.sha, ...(subject !== undefined && {commit_title: subject})});
	deps.log.info('github action', {op: 'pr merge', account: s.gh.account});
	let note = '';
	if (p.has('--delete-branch')) {
		if (x.head.repo?.full_name?.toLowerCase() !== `${s.repo.owner}/${s.repo.name}`.toLowerCase() || !x.head.ref) note = '; the branch is in another repository, not deleted';
		else {
			await s.gh
				.send('DELETE', `${s.base}/git/refs/heads/${encodeRef(ref(x.head.ref))}`)
				.then(() => (note = `; branch ${x.head.ref} deleted`))
				.catch((err: Error) => (note = `; branch not deleted: ${err.message}`));
		}
	}
	ctx.print(`✓ #${n} merged (${method}) at ${x.head.sha?.slice(0, 12)}${note}`);
}

async function setState(args: string[], ctx: CommandContext, deps: Deps, state: 'open' | 'closed', sub: string): Promise<void> {
	const p = parse(args, {}, where(sub));
	const n = number(p.positional[0], 'pull request number');
	const s = await openRepo(deps, p, where(sub));
	await s.gh.send('PATCH', `${s.base}/pulls/${n}`, {state});
	deps.log.info('github action', {op: `pr ${sub}`, account: s.gh.account});
	ctx.print(`✓ #${n} ${state === 'open' ? 'reopened' : 'closed'}`);
}

async function ready(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {}, where('ready'));
	const n = number(p.positional[0], 'pull request number');
	const s = await openRepo(deps, p, where('ready'));
	const x = await pull(s, n);
	if (!x.draft) return ctx.print(`#${n} is not a draft`);
	if (!x.node_id) throw new Error('GitHub sent no node id for the pull request');
	await s.gh.graphql('mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { clientMutationId } }', {id: x.node_id});
	deps.log.info('github action', {op: 'pr ready', account: s.gh.account});
	ctx.print(`✓ #${n} is ready for review`);
}

export async function runPr(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const [sub, ...rest] = args;
	switch (sub) {
		case 'list':
		case 'ls':
			return list(rest, ctx, deps);
		case 'view':
			return view(rest, ctx, deps);
		case 'diff':
			return diff(rest, ctx, deps);
		case 'checks':
			return checks(rest, ctx, deps);
		case 'create':
			return create(rest, ctx, deps);
		case 'edit':
			return edit(rest, ctx, deps);
		case 'comment':
			return comment(rest, ctx, deps);
		case 'review':
			return review(rest, ctx, deps);
		case 'merge':
			return merge(rest, ctx, deps);
		case 'close':
			return setState(rest, ctx, deps, 'closed', 'close');
		case 'reopen':
			return setState(rest, ctx, deps, 'open', 'reopen');
		case 'ready':
			return ready(rest, ctx, deps);
		case undefined:
			if (ctx.showHelp) return ctx.showHelp(['pr']);
			throw Object.assign(new Error('Usage: github pr <subcommand>. See "github pr help"'), {kind: 'usage'});
		default:
			throw Object.assign(new Error(`Unknown subcommand "pr ${sub.slice(0, 40)}". See "github pr help"`), {kind: 'usage'});
	}
}

