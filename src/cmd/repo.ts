import type {CommandContext, StyledCell, Subcommand} from '../../../../src/api.js';
import {limit, login, oneOf, ref, text} from '../args.js';
import {line, span, table} from '../deps/core.js';
import {one, out, untrusted, when} from '../format.js';
import {ACCOUNT_DOCS, ACCOUNT_USAGE, bodyOf, openRepo, openUser, parse, REPO_DOCS, REPO_USAGE, type Deps} from '../session.js';

type Repository = {
	full_name?: string;
	private?: boolean;
	visibility?: string;
	archived?: boolean;
	fork?: boolean;
	default_branch?: string;
	description?: string | null;
	stargazers_count?: number;
	forks_count?: number;
	open_issues_count?: number;
	html_url?: string;
	pushed_at?: string;
	permissions?: {admin?: boolean; push?: boolean; pull?: boolean};
};
type Release = {id: number; tag_name?: string; name?: string | null; draft?: boolean; prerelease?: boolean; published_at?: string | null; created_at?: string; html_url?: string; body?: string | null; author?: {login?: string}; assets?: {name?: string; size?: number}[]};

const usage = (message: string) => Object.assign(new Error(message), {kind: 'usage'});

export const repoDocs: Subcommand = {
	name: 'repo',
	usage: 'github repo <subcommand>',
	description: 'Repositories: details and lists',
	args: [{name: 'subcommand', description: 'view or list'}],
	agent: 'confirm',
	subcommands: [
		{name: 'view', usage: `github repo view ${REPO_USAGE}`, description: 'A repository: visibility, default branch, your rights', options: REPO_DOCS},
		{
			name: 'list',
			aliases: ['ls'],
			usage: `github repo list [owner] [--limit <n>] ${ACCOUNT_USAGE}`,
			description: 'Your repositories, or a user’s or organization’s',
			args: [{name: 'owner', description: 'A user or organization (default: yours, by last push)'}],
			options: [{name: '--limit', value: '<n>', description: 'At most this many (1 to 100, default 30)'}, ...ACCOUNT_DOCS],
		},
	],
};

export async function runRepo(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const [sub, ...rest] = args;
	if (sub === 'view') {
		const p = parse(rest, {}, 'github repo view');
		const s = await openRepo(deps, p, 'github repo view');
		const r = await s.gh.get<Repository>(s.base);
		const b = (t: string) => span(t, {bold: true});
		const rights = r.permissions ? (r.permissions.admin ? 'admin' : r.permissions.push ? 'write' : r.permissions.pull ? 'read' : 'none') : 'unknown';
		const rows: StyledCell[][] = [
			[b('Visibility'), [one(r.visibility ?? (r.private ? 'private' : 'public'), 20), r.archived ? span(' (archived)', {tone: 'warn'}) : '', r.fork ? span(' (fork)', {tone: 'muted'}) : '']],
			[b('Default branch'), one(r.default_branch, 100)],
			[b('Description'), one(r.description, 300)],
			[b('Stars, forks'), `${r.stargazers_count ?? 0}, ${r.forks_count ?? 0}`],
			[b('Open issues and PRs'), String(r.open_issues_count ?? 0)],
			[b('Last push'), when(r.pushed_at)],
			[b(`Rights of ${s.gh.account}`), rights],
			[b('URL'), one(r.html_url, 200)],
		];
		return out(ctx, [line(span(one(r.full_name, 140), {bold: true})), table(rows)]);
	}
	if (sub === 'list' || sub === 'ls') {
		const p = parse(rest, {'--limit': {value: true}}, 'github repo list');
		const n = limit(p.one('--limit'));
		const owner = p.positional[0] !== undefined ? login(p.positional[0]) : undefined;
		const s = await openUser(deps, p);
		const repos = owner
			? await s.gh.get<Repository[]>(`/users/${owner}/repos`, {per_page: n, sort: 'pushed'})
			: await s.gh.get<Repository[]>('/user/repos', {per_page: n, sort: 'pushed', affiliation: 'owner,collaborator,organization_member'});
		if (repos.length === 0) return ctx.print('No repositories');
		return out(ctx, [
			table(
				repos.map(r => [span(one(r.full_name, 100), {bold: true}), span(one(r.visibility ?? (r.private ? 'private' : 'public'), 10), {tone: r.private ? 'warn' : 'muted'}), one(r.description, 80), when(r.pushed_at)]),
				{head: ['Repository', 'Visibility', 'Description', 'Last push'], flex: 2},
			),
		]);
	}
	if (sub === undefined) {
		if (ctx.showHelp) return ctx.showHelp(['repo']);
		throw usage('Usage: github repo <subcommand>. See "github repo help"');
	}
	throw usage(`Unknown subcommand "repo ${sub.slice(0, 40)}". See "github repo help"`);
}

export const releaseDocs: Subcommand = {
	name: 'release',
	usage: 'github release <subcommand>',
	description: 'Releases: list, read, publish',
	args: [{name: 'subcommand', description: 'list, view or create'}],
	agent: 'confirm',
	subcommands: [
		{
			name: 'list',
			aliases: ['ls'],
			usage: `github release list [--limit <n>] ${REPO_USAGE}`,
			description: 'Releases of a repository',
			options: [{name: '--limit', value: '<n>', description: 'At most this many (1 to 100, default 20)'}, ...REPO_DOCS],
		},
		{
			name: 'view',
			usage: `github release view [tag] ${REPO_USAGE}`,
			description: 'A release with its notes and assets',
			args: [{name: 'tag', description: 'The tag (default: the latest release)'}],
			options: REPO_DOCS,
		},
		{
			name: 'create',
			usage: `github release create <tag> [-t <title>] [--notes <text> | --notes-file <path>] [--generate-notes] [--target <branch>] [--draft] [--prerelease] ${REPO_USAGE}`,
			description: 'Publish a release (no asset uploads)',
			args: [{name: 'tag', description: 'The tag; made from --target when it does not exist'}],
			options: [
				{name: '--title', aliases: ['-t'], value: '<title>', description: 'The release title (default: the tag)'},
				{name: '--notes', value: '<text>', description: 'The notes (quote them)'},
				{name: '--notes-file', value: '<path>', description: 'The notes from a file in /workplace, /stage or the temp dir'},
				{name: '--generate-notes', description: 'Let GitHub write the notes from the merged pull requests'},
				{name: '--target', value: '<branch>', description: 'The branch or commit for a new tag (default: the default branch)'},
				{name: '--draft', description: 'Save as a draft, not published'},
				{name: '--prerelease', description: 'Mark as a pre-release'},
				...REPO_DOCS,
			],
		},
	],
};

export async function runRelease(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const [sub, ...rest] = args;
	if (sub === 'list' || sub === 'ls') {
		const p = parse(rest, {'--limit': {value: true}}, 'github release list');
		const n = limit(p.one('--limit'), 20);
		const s = await openRepo(deps, p, 'github release list');
		const releases = await s.gh.get<Release[]>(`${s.base}/releases`, {per_page: n});
		if (releases.length === 0) return ctx.print('No releases');
		return out(ctx, [
			table(
				releases.map(r => [span(one(r.tag_name, 60), {bold: true}), one(r.name, 80), r.draft ? span('draft', {tone: 'warn'}) : r.prerelease ? span('pre-release', {tone: 'warn'}) : span('release', {tone: 'ok'}), when(r.published_at ?? r.created_at)]),
				{head: ['Tag', 'Title', 'Kind', 'Published'], flex: 1},
			),
		]);
	}
	if (sub === 'view') {
		const p = parse(rest, {}, 'github release view');
		const tag = p.positional[0] !== undefined ? ref(p.positional[0], 'tag') : undefined;
		const s = await openRepo(deps, p, 'github release view');
		const r = await s.gh.get<Release>(tag ? `${s.base}/releases/tags/${encodeURIComponent(tag)}` : `${s.base}/releases/latest`);
		out(ctx, [
			line(span(one(r.tag_name, 80), {bold: true}), ` ${one(r.name, 120)}`, r.draft ? span(' draft', {tone: 'warn'}) : '', r.prerelease ? span(' pre-release', {tone: 'warn'}) : ''),
			line(span(`${when(r.published_at ?? r.created_at)} by ${one(r.author?.login, 40)} · ${one(r.html_url, 200)}`, {tone: 'muted'})),
			...((r.assets ?? []).length ? [table((r.assets ?? []).map(a => [one(a.name, 120), span(`${Math.round((a.size ?? 0) / 1024)} KiB`, {tone: 'muted'})]))] : []),
		]);
		return ctx.print(untrusted('notes', r.body ?? ''));
	}
	if (sub === 'create') {
		const p = parse(rest, {'--title': {value: true, alias: '-t'}, '--notes': {value: true}, '--notes-file': {value: true}, '--generate-notes': {}, '--target': {value: true}, '--draft': {}, '--prerelease': {}}, 'github release create');
		const tag = ref(p.positional[0] ?? '', 'tag');
		const title = p.one('--title') !== undefined ? text(p.one('--title')!, 'title', 256) : undefined;
		const target = p.one('--target') !== undefined ? ref(p.one('--target')!) : undefined;
		const s = await openRepo(deps, p, 'github release create');
		const notes = await bodyOf(deps, p, {flag: '--notes', fileFlag: '--notes-file'});
		const made = await s.gh.send<Release>('POST', `${s.base}/releases`, {
			tag_name: tag,
			name: title ?? tag,
			...(notes !== undefined && {body: notes}),
			...(target && {target_commitish: target}),
			...(p.has('--generate-notes') && {generate_release_notes: true}),
			draft: p.has('--draft'),
			prerelease: p.has('--prerelease'),
		});
		deps.log.info('github action', {op: 'release create', account: s.gh.account});
		return ctx.print(`✓ Release ${one(made.tag_name, 80)}${p.has('--draft') ? ' (draft)' : ''}: ${one(made.html_url, 200)}`);
	}
	if (sub === undefined) {
		if (ctx.showHelp) return ctx.showHelp(['release']);
		throw usage('Usage: github release <subcommand>. See "github release help"');
	}
	throw usage(`Unknown subcommand "release ${sub.slice(0, 40)}". See "github release help"`);
}

type Found = {full_name?: string; description?: string | null; stargazers_count?: number; number?: number; title?: string; state?: string; repository_url?: string; html_url?: string; pull_request?: unknown; path?: string; repository?: {full_name?: string}};

export const searchDocs: Subcommand = {
	name: 'search',
	usage: 'github search <subcommand>',
	description: 'Search GitHub: repositories, issues and pull requests, code',
	args: [{name: 'subcommand', description: 'repos, issues or code'}],
	agent: 'confirm',
	subcommands: (['repos', 'issues', 'code'] as const).map(kind => ({
		name: kind,
		usage: `github search ${kind} <query>… [--limit <n>] ${ACCOUNT_USAGE}`,
		description: kind === 'repos' ? 'Search repositories' : kind === 'issues' ? 'Search issues and pull requests (is:pr, repo:owner/name…)' : 'Search code (repo:owner/name, path:, language:…)',
		args: [{name: 'query', description: 'GitHub search words and qualifiers'}],
		options: [{name: '--limit', value: '<n>', description: 'At most this many (1 to 50, default 20)'}, ...ACCOUNT_DOCS],
	})),
};

export async function runSearch(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const [sub, ...rest] = args;
	if (sub === undefined) {
		if (ctx.showHelp) return ctx.showHelp(['search']);
		throw usage('Usage: github search <subcommand>. See "github search help"');
	}
	const kind = oneOf(sub, ['repos', 'issues', 'code'] as const, 'github search', 'repos');
	const p = parse(rest, {'--limit': {value: true}}, `github search ${kind}`);
	const n = limit(p.one('--limit'), 20, 50);
	if (p.positional.length === 0) throw usage(`Give the query: github search ${kind} <query>…`);
	const q = text(p.positional.join(' '), 'query', 256);
	const s = await openUser(deps, p);
	const {items = [], total_count: total = 0} = await s.gh.get<{items?: Found[]; total_count?: number}>(`/search/${kind === 'repos' ? 'repositories' : kind}`, {q, per_page: n});
	if (items.length === 0) return ctx.print('Nothing found');
	const rows: StyledCell[][] =
		kind === 'repos'
			? items.map(r => [span(one(r.full_name, 100), {bold: true}), span(`★ ${r.stargazers_count ?? 0}`, {tone: 'muted'}), one(r.description, 90)])
			: kind === 'issues'
				? items.map(i => [span(`${one(i.repository_url?.replace('https://api.github.com/repos/', ''), 80)}#${i.number}`, {bold: true}), span(i.pull_request ? 'PR' : 'issue', {tone: 'muted'}), one(i.state, 10), one(i.title, 90)])
				: items.map(c => [span(one(c.repository?.full_name, 80), {bold: true}), one(c.path, 160)]);
	out(ctx, [table(rows), line(span(`${items.length} of ${total}`, {tone: 'muted'}))]);
}
