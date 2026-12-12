import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import {parseRepo, readCheckout, repoOfRemote, runGit} from '../src/git.js';
import {fakeGit, tmp} from './helpers.js';

test('github.com remotes in every form; other hosts are not GitHub', () => {
	for (const url of ['git@github.com:hyenayena/yena.git', 'ssh://git@github.com/hyenayena/yena', 'https://github.com/hyenayena/yena.git', 'https://x-access-token@github.com/hyenayena/yena/']) {
		assert.deepEqual(repoOfRemote(url), {owner: 'hyenayena', name: 'yena'}, url);
	}
	for (const url of ['git@gitlab.com:a/b.git', 'https://github.com.evil.example/a/b', 'https://github.com/a', 'file:///tmp/x']) assert.equal(repoOfRemote(url), undefined, url);
});

test('owner/name is checked', () => {
	assert.deepEqual(parseRepo('octo-org/my.repo'), {owner: 'octo-org', name: 'my.repo'});
	for (const bad of ['a', 'a/b/c', '-x/y', 'a/..', 'a b/c', 'a/' + 'x'.repeat(101)]) assert.throws(() => parseRepo(bad), /Not a repository/, bad);
});

test('a checkout gives its repository, branch and yena account', async () => {
	const git = fakeGit({'/w/p': {remote: 'git@github.com:o/r.git', branch: 'feat/x', account: 'yena'}, '/w/q': {remote: 'git@gitlab.com:o/r.git'}});
	assert.deepEqual(await readCheckout(git, '/w/p'), {root: '/w/p', repo: {owner: 'o', name: 'r'}, branch: 'feat/x', account: 'yena'});
	assert.deepEqual(await readCheckout(git, '/w/q'), {root: '/w/q'});
	await assert.rejects(readCheckout(git, '/w/none'), /is not a git repository/);
	await assert.rejects(readCheckout(git, 'relative'), /absolute path/);
});

test('real git: hooks and fsmonitor of the repository never run', async () => {
	const dir = await tmp();
	execFileSync('git', ['init', '-q', '-b', 'main', dir]);
	execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'git@github.com:o/r.git']);
	execFileSync('git', ['-C', dir, 'config', 'core.fsmonitor', `sh -c 'touch ${dir}/pwned'`]);
	const checkout = await readCheckout(runGit, dir);
	assert.deepEqual(checkout.repo, {owner: 'o', name: 'r'});
	assert.equal(checkout.branch, 'main');
	assert.throws(() => execFileSync('test', ['-e', `${dir}/pwned`]));
});
