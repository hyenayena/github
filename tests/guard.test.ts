import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkApiPath} from '../src/guard.js';

const refused = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string) =>
	assert.throws(() => checkApiPath(method, path), (e: Error & {kind?: string}) => e.kind === 'invalid' && /does not reach this endpoint/.test(e.message), `${method} ${path}`);
const allowed = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string) => assert.doesNotThrow(() => checkApiPath(method, path), `${method} ${path}`);

test('credentials, keys, secrets, hooks and runner tokens are never reached, read or write', () => {
	for (const m of ['GET', 'POST', 'DELETE'] as const) {
		for (const p of [
			'/authorizations',
			'/applications/123/token',
			'/app/installations/1/access_tokens',
			'/graphql',
			'/user/keys',
			'/user/gpg_keys/5',
			'/user/emails',
			'/repos/o/r/keys',
			'/repos/o/r/hooks/1/config',
			'/orgs/acme/hooks',
			'/repos/o/r/actions/secrets/NPM',
			'/orgs/acme/actions/secrets',
			'/repos/o/r/dependabot/secrets',
			'/repos/o/r/environments/prod/secrets',
			'/repos/o/r/actions/variables',
			'/repos/o/r/actions/runners/registration-token',
			'/orgs/acme/personal-access-tokens',
			'/repos/o/r/transfer',
			'/admin/users',
		]) refused(m, p);
	}
});

test('escapes and case do not get around the rules', () => {
	refused('GET', '/repos/o/r/%6Beys');
	refused('GET', '/USER/KEYS');
	refused('GET', '/repos/o/r/hooks/');
	refused('PUT', '/repos/o/r/actions/secrets%2FX');
});

test('writes that widen access or publish are refused; reading them is fine', () => {
	for (const [m, p] of [
		['DELETE', '/repos/o/r'],
		['PATCH', '/repos/o/r'],
		['PUT', '/repos/o/r/collaborators/eve'],
		['PATCH', '/orgs/acme'],
		['PUT', '/orgs/acme/memberships/eve'],
		['POST', '/orgs/acme/repos'],
		['PUT', '/repos/o/r/branches/main/protection'],
		['POST', '/gists'],
		['POST', '/user/repos'],
		['PATCH', '/user'],
		['PUT', '/repos/o/r/actions/permissions'],
	] as const) {
		refused(m, p);
	}
	for (const p of ['/repos/o/r', '/repos/o/r/collaborators', '/orgs/acme', '/gists', '/user', '/repos/o/r/branches/main/protection']) allowed('GET', p);
});

test('ordinary endpoints pass', () => {
	allowed('GET', '/repos/o/r/pulls');
	allowed('POST', '/repos/o/r/labels');
	allowed('POST', '/repos/o/r/issues/3/comments');
	allowed('PATCH', '/repos/o/r/milestones/2');
	allowed('DELETE', '/repos/o/r/issues/3/labels/bug');
	allowed('GET', '/orgs/acme/repos');
	allowed('POST', '/repos/o/r/actions/workflows/ci.yml/dispatches');
});
