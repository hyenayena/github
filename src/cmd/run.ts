import type {CommandContext, StyledCell, StyledSpan, Subcommand} from '../../../../src/api.js';
import {limit, number, offset, oneOf, ref} from '../args.js';
import {line, span, table} from '../deps/core.js';
import {one, out, untrusted, when} from '../format.js';
import {openRepo, parse, REPO_DOCS, REPO_USAGE, type Deps} from '../session.js';

type Run = {
	id: number;
	name?: string;
	display_title?: string;
	status?: string;
	conclusion?: string | null;
	head_branch?: string;
	head_sha?: string;
	event?: string;
	run_attempt?: number;
	html_url?: string;
	created_at?: string;
	updated_at?: string;
};
type Step = {name?: string; status?: string; conclusion?: string | null; number?: number};
type Job = {id: number; name?: string; status?: string; conclusion?: string | null; started_at?: string; completed_at?: string | null; steps?: Step[]};

const ID = {name: 'id', description: 'The run id (github run list)'};
const where = (sub: string) => `github run ${sub}`;
const usage = (message: string) => Object.assign(new Error(message), {kind: 'usage'});
const MAX_LOG = 4 * 1024 * 1024;
const WORKFLOW = /^([A-Za-z0-9._-]{1,100}\.ya?ml|\d{1,12})$/;

export const runDocs: Subcommand = {
	name: 'run',
	usage: 'github run <subcommand>',
	description: 'GitHub Actions runs: list, jobs, logs, rerun, cancel',
	args: [{name: 'subcommand', description: 'What to do with workflow runs'}],
	agent: 'confirm',
	subcommands: [
		{
			name: 'list',
			aliases: ['ls'],
			usage: `github run list [--branch <branch>] [--workflow <file>] [--status <status>] [--limit <n>] ${REPO_USAGE}`,
			description: 'Recent workflow runs',
			options: [
				{name: '--branch', value: '<branch>', description: 'Only on this branch'},
				{name: '--workflow', value: '<file>', description: 'Only of this workflow (ci.yml, or its id)'},
				{name: '--status', value: '<status>', description: 'queued, in_progress, completed, success, failure…'},
				{name: '--limit', value: '<n>', description: 'At most this many (1 to 100, default 20)'},
				...REPO_DOCS,
			],
		},
		{name: 'view', usage: `github run view <id> ${REPO_USAGE}`, description: 'A run with its jobs and their steps', args: [ID], options: REPO_DOCS},
		{
			name: 'log',
			usage: `github run log <job-id> [--tail <lines>] [--from <n>] ${REPO_USAGE}`,
			description: 'The log of one job (github run view shows the job ids)',
			args: [{name: 'job-id', description: 'The job id'}],
			options: [
				{name: '--tail', value: '<lines>', description: 'Only the last lines (default 200; 0 for the whole log)'},
				{name: '--from', value: '<n>', description: 'The text from this character on'},
				...REPO_DOCS,
			],
		},
		{
			name: 'rerun',
			usage: `github run rerun <id> [--failed] ${REPO_USAGE}`,
			description: 'Run a workflow run again',
			args: [ID],
			options: [{name: '--failed', description: 'Only its failed jobs'}, ...REPO_DOCS],
		},
		{name: 'cancel', usage: `github run cancel <id> ${REPO_USAGE}`, description: 'Cancel a run in progress', args: [ID], options: REPO_DOCS},
	],
};

export const resultOf = (status: string | undefined, conclusion: string | null | undefined): StyledSpan => {
	if (status !== 'completed') return span(one(status ?? 'unknown', 20), {tone: 'warn'});
	const c = conclusion ?? 'unknown';
	return span(one(c, 20), {tone: c === 'success' ? 'ok' : c === 'skipped' || c === 'neutral' ? 'muted' : 'error'});
};

async function list(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--branch': {value: true}, '--workflow': {value: true}, '--status': {value: true}, '--limit': {value: true}}, where('list'));
	const n = limit(p.one('--limit'), 20);
	const branch = p.one('--branch') !== undefined ? ref(p.one('--branch')!) : undefined;
	const workflow = p.one('--workflow');
	if (workflow !== undefined && !WORKFLOW.test(workflow)) throw Object.assign(new Error('--workflow is a workflow file name (ci.yml) or its id'), {kind: 'invalid'});
	const status = p.one('--status') !== undefined ? oneOf(p.one('--status'), ['queued', 'in_progress', 'completed', 'waiting', 'requested', 'pending', 'success', 'failure', 'cancelled', 'skipped', 'timed_out', 'action_required', 'neutral', 'stale'] as const, '--status', 'completed') : undefined;
	const s = await openRepo(deps, p, where('list'));
	const path = workflow !== undefined ? `${s.base}/actions/workflows/${encodeURIComponent(workflow)}/runs` : `${s.base}/actions/runs`;
	const {workflow_runs: runs = []} = await s.gh.get<{workflow_runs?: Run[]}>(path, {per_page: n, ...(branch && {branch}), ...(status && {status})});
	if (runs.length === 0) return ctx.print('No workflow runs');
	out(ctx, [
		table(
			runs.map(r => [span(String(r.id), {bold: true}), resultOf(r.status, r.conclusion), one(r.name, 40), one(r.display_title, 60), span(one(r.head_branch, 40), {tone: 'muted'}), one(r.event, 20), when(r.created_at)]),
			{head: ['Run', 'Result', 'Workflow', 'Title', 'Branch', 'Event', 'Started'], flex: 3},
		),
	]);
}

async function view(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {}, where('view'));
	const id = number(p.positional[0], 'run id');
	const s = await openRepo(deps, p, where('view'));
	const [r, {jobs = []}] = await Promise.all([s.gh.get<Run>(`${s.base}/actions/runs/${id}`), s.gh.get<{jobs?: Job[]}>(`${s.base}/actions/runs/${id}/jobs`, {per_page: 100})]);
	out(ctx, [
		line(span(`Run ${r.id}`, {bold: true}), ' ', resultOf(r.status, r.conclusion), ` ${one(r.name, 60)} · ${one(r.head_branch, 40)}@${one(r.head_sha?.slice(0, 12), 12)} · ${one(r.event, 20)} · attempt ${r.run_attempt ?? 1}`),
		line(span(one(r.html_url, 200), {tone: 'muted'})),
	]);
	if (jobs.length === 0) return ctx.print('No jobs');
	const rows: StyledCell[][] = [];
	for (const j of jobs) {
		rows.push([span(`job ${j.id}`, {bold: true}), resultOf(j.status, j.conclusion), span(one(j.name, 80), {bold: true})]);
		for (const st of j.steps ?? []) if (st.conclusion !== 'success' && st.conclusion !== 'skipped') rows.push(['', resultOf(st.status, st.conclusion), `  ${st.number ?? ''}. ${one(st.name, 80)}`]);
	}
	out(ctx, [table(rows), line(span('Steps that passed or were skipped are left out; a job’s log: github run log <job-id>', {tone: 'muted'}))]);
}

async function log(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--tail': {value: true}, '--from': {value: true}}, where('log'));
	const id = number(p.positional[0], 'job id');
	const tailText = p.one('--tail');
	if (tailText !== undefined && !/^\d{1,6}$/.test(tailText)) throw Object.assign(new Error('--tail is a number of lines (0 for all)'), {kind: 'invalid'});
	const tail = tailText === undefined ? 200 : Number(tailText);
	const from = offset(p.one('--from'));
	const s = await openRepo(deps, p, where('log'));
	const reply = await s.gh.request({path: `${s.base}/actions/jobs/${id}/logs`, accept: 'application/vnd.github+json', download: true, maxBytes: MAX_LOG});
	const lines = reply.text.split('\n');
	const shown = tail > 0 && lines.length > tail ? lines.slice(-tail) : lines;
	const head = tail > 0 && lines.length > tail ? ` (last ${tail} of ${lines.length} lines; --tail 0 for all)` : '';
	ctx.print(untrusted(`log of job ${id}${head}`, shown.join('\n'), from));
}

async function rerun(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {'--failed': {}}, where('rerun'));
	const id = number(p.positional[0], 'run id');
	const s = await openRepo(deps, p, where('rerun'));
	await s.gh.send('POST', `${s.base}/actions/runs/${id}/${p.has('--failed') ? 'rerun-failed-jobs' : 'rerun'}`);
	deps.log.info('github action', {op: 'run rerun', account: s.gh.account});
	ctx.print(`✓ Run ${id} started again${p.has('--failed') ? ' (failed jobs)' : ''}`);
}

async function cancel(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const p = parse(args, {}, where('cancel'));
	const id = number(p.positional[0], 'run id');
	const s = await openRepo(deps, p, where('cancel'));
	await s.gh.send('POST', `${s.base}/actions/runs/${id}/cancel`);
	deps.log.info('github action', {op: 'run cancel', account: s.gh.account});
	ctx.print(`✓ Run ${id} is being cancelled`);
}

export async function runRun(args: string[], ctx: CommandContext, deps: Deps): Promise<void> {
	const [sub, ...rest] = args;
	switch (sub) {
		case 'list':
		case 'ls':
			return list(rest, ctx, deps);
		case 'view':
			return view(rest, ctx, deps);
		case 'log':
			return log(rest, ctx, deps);
		case 'rerun':
			return rerun(rest, ctx, deps);
		case 'cancel':
			return cancel(rest, ctx, deps);
		case undefined:
			if (ctx.showHelp) return ctx.showHelp(['run']);
			throw usage('Usage: github run <subcommand>. See "github run help"');
		default:
			throw usage(`Unknown subcommand "run ${sub.slice(0, 40)}". See "github run help"`);
	}
}
