import assert from 'node:assert/strict';
import {beforeEach, test} from 'node:test';
import {apiUrl, createGitHub} from '../src/client.js';
import {forgetTokens, Token} from '../src/secret.js';
import {fakeHttp, on, recordingLog, TOKEN, type Route} from './helpers.js';

beforeEach(() => forgetTokens());

const client = (routes: Route[]) => {
	const {http, sent} = fakeHttp(routes);
	const {log, records} = recordingLog();
	return {gh: createGitHub({http, token: new Token(TOKEN), account: 'yena', log}), sent, records};
};

test('apiUrl keeps every request on api.github.com', () => {
	assert.equal(apiUrl('/repos/o/r/pulls', {state: 'open', skip: undefined}).href, 'https://api.github.com/repos/o/r/pulls?state=open');
	for (const bad of ['repos/o/r', '//evil.example/x', 'https://evil.example/x', '/\\evil.example', '/a/../../user/keys', '/a/%2e%2e/user', '/a/./b', '/x\u0000y', '/x\ny', '/' + 'a'.repeat(2001)]) {
		assert.throws(() => apiUrl(bad), (e: Error & {kind?: string}) => e.kind === 'invalid', bad);
	}
});

test('the token goes only in the Authorization header to api.github.com; the version and agent are set', async () => {
	const {gh, sent} = client([on('GET', '/user', {json: {login: 'yenahyena'}})]);
	assert.deepEqual(await gh.get('/user'), {login: 'yenahyena'});
	assert.equal(sent.length, 1);
	assert.equal(new URL(sent[0]!.url).origin, 'https://api.github.com');
	assert.equal(sent[0]!.headers['authorization'], `Bearer ${TOKEN}`);
	assert.equal(sent[0]!.headers['x-github-api-version'], '2022-11-28');
	assert.equal(sent[0]!.headers['user-agent'], 'yena-github');
});

test('a redirect within api.github.com is followed; away from it is refused for API calls', async () => {
	const moved: Route = on('GET', '/repos/old/r', {status: 301, headers: {location: 'https://api.github.com/repositories/42'}});
	const target: Route = on('GET', '/repositories/42', {json: {full_name: 'new/r'}});
	const away: Route = on('GET', '/repos/o/r/x', {status: 302, headers: {location: 'https://evil.example/steal'}});
	const {gh, sent} = client([moved, target, away]);
	assert.deepEqual(await gh.get('/repos/old/r'), {full_name: 'new/r'});
	assert.ok(sent.every(s => new URL(s.url).origin === 'https://api.github.com'));
	await assert.rejects(gh.get('/repos/o/r/x'), /redirected away from api\.github\.com/);
	assert.ok(!sent.some(s => s.url.includes('evil.example')), 'nothing went to the other host');
});

test('a log download follows only to GitHub’s download hosts, without the token', async () => {
	const job: Route = on('GET', '/repos/o/r/actions/jobs/7/logs', {status: 302, headers: {location: 'https://pipelines.actions.githubusercontent.com/serviceHosts/x/log?sig=abc'}});
	const blob: Route = req => (req.url.startsWith('https://pipelines.actions.githubusercontent.com/') ? {text: 'step 1\nstep 2'} : undefined);
	const {gh, sent} = client([job, blob]);
	const reply = await gh.request({path: '/repos/o/r/actions/jobs/7/logs', download: true});
	assert.equal(reply.text, 'step 1\nstep 2');
	assert.equal(sent.length, 2);
	assert.equal(sent[1]!.headers['authorization'], undefined, 'no token to the download host');
	const bad = client([on('GET', '/repos/o/r/actions/jobs/8/logs', {status: 302, headers: {location: 'https://evil.example/log'}})]);
	await assert.rejects(bad.gh.request({path: '/repos/o/r/actions/jobs/8/logs', download: true}), /unexpected host \(evil\.example\); not fetched/);
	assert.equal(bad.sent.length, 1);
});

test('errors name what to do, never carry the token, and log metadata only', async () => {
	const echo = `Bad credentials for ${TOKEN}`;
	const {gh, records} = client([
		on('GET', '/a', {status: 401, json: {message: echo}}),
		on('GET', '/b', {status: 404, json: {message: 'Not Found'}}),
		on('POST', '/c', {status: 422, json: {message: 'Validation Failed', errors: [{resource: 'PullRequest', code: 'custom', message: `No commits between main and ${TOKEN}`}]}}),
		on('GET', '/d', {status: 403, headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000'}, json: {message: 'API rate limit exceeded'}}),
		on('GET', '/e', {status: 403, json: {message: 'Resource not accessible by personal access token'}}),
	]);
	const failures = await Promise.all([gh.get('/a'), gh.get('/b'), gh.send('POST', '/c', {title: 'x'}), gh.get('/d'), gh.get('/e')].map(p => p.then(() => undefined, (e: Error & {kind?: string}) => e)));
	assert.match(failures[0]!.message, /^GitHub refused the token of account "yena" \(expired, revoked or wrong\)\. Set a new one \(only you type it\): account secret yena token$/);
	assert.equal(failures[1]!.kind, 'not-found');
	assert.match(failures[1]!.message, /Not found on GitHub: \/b \(or the token of "yena" cannot see it\)/);
	assert.equal(failures[2]!.kind, 'invalid');
	assert.match(failures[2]!.message, /Validation Failed; No commits between main and \[github token\]/);
	assert.match(failures[3]!.message, /rate limit for account "yena" is used up until \d\d:\d\d UTC/);
	assert.match(failures[4]!.message, /refused \(403\): Resource not accessible.*may lack a permission/);
	for (const f of failures) assert.ok(!f!.message.includes(TOKEN));
	const text = JSON.stringify(records);
	assert.ok(!text.includes(TOKEN) && !text.includes('/a') && !text.includes('title'), 'no token, path or body in the log');
	assert.ok(records.every(r => r.msg === 'github request'));
});

test('a body with a secret is refused before anything is sent', async () => {
	const {gh, sent} = client([on('POST', '/repos/o/r/issues', {status: 201, json: {number: 1}})]);
	await assert.rejects(gh.send('POST', '/repos/o/r/issues', {title: 'leak', body: `here ${'ghp_' + 'C'.repeat(36)}`}), /looks like it holds a secret/);
	assert.equal(sent.length, 0);
});

test('a secret in the path or the query is refused too', async () => {
	const {gh, sent} = client([]);
	const key = 'sk-ant-api03-' + 'abcdEFGH1234'.repeat(3);
	await assert.rejects(gh.get('/search/code', {q: `${key} in:file`}), /looks like it holds a secret \(Anthropic key\)/);
	await assert.rejects(gh.get(`/repos/o/r/labels/${key}`), /looks like it holds a secret/);
	assert.equal(sent.length, 0);
});

test('graphql errors are reported; data is returned', async () => {
	const {gh} = client([on('POST', '/graphql', req => ((req.json as {variables: {id: string}}).variables.id === 'ok' ? {json: {data: {x: 1}}} : {json: {errors: [{message: 'Could not resolve'}]}}))]);
	assert.deepEqual(await gh.graphql('query', {id: 'ok'}), {x: 1});
	await assert.rejects(gh.graphql('query', {id: 'no'}), /GitHub: Could not resolve/);
});
