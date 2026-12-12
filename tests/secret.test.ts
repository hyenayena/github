import assert from 'node:assert/strict';
import {beforeEach, test} from 'node:test';
import {inspect} from 'node:util';
import {forgetTokens, refuseSecrets, remember, scrub, secretIn, Token} from '../src/secret.js';
import {recordingLog, TOKEN, TOKEN2} from './helpers.js';

beforeEach(() => forgetTokens());

test('a Token never shows its value: JSON, inspect, template strings, spreading, keys', () => {
	const t = new Token(TOKEN);
	const holder = {t, nested: {t}};
	for (const shown of [JSON.stringify(holder), inspect(holder, {depth: 5, showHidden: true}), `${t}`, String(t), JSON.stringify({...t}), Object.keys(t).join(','), inspect(t)]) {
		assert.ok(!shown.includes(TOKEN), shown);
		assert.ok(!shown.includes(TOKEN.slice(4, 20)), 'not even a part');
	}
	assert.equal(t.reveal(), TOKEN);
});

test('the token kind comes from the prefix only', () => {
	assert.equal(new Token(TOKEN).type, 'classic');
	assert.equal(new Token(TOKEN2).type, 'fine-grained');
	assert.equal(new Token('gho_' + 'a'.repeat(36)).type, 'OAuth');
	assert.equal(new Token('something').type, 'unknown');
});

test('remember registers one log redactor; scrub masks remembered values and token shapes', () => {
	const {log, redactors} = recordingLog();
	remember(new Token(TOKEN), log);
	remember(new Token(TOKEN2), log);
	assert.equal(redactors.length, 1);
	const masked = redactors[0]!(`a ${TOKEN} b ${TOKEN2} c ghs_${'x'.repeat(36)}`);
	assert.equal(masked, 'a [github token] b [github token] c [github token]');
	assert.equal(scrub('no secret here'), 'no secret here');
});

test('secretIn finds keys, tokens and private keys, and leaves ordinary text alone', () => {
	const hits: [string, string][] = [
		[`use ${'ghp_' + 'A'.repeat(36)} now`, 'GitHub token'],
		['-----BEGIN OPENSSH PRIVATE KEY-----\nabc', 'private key'],
		['key sk-ant-api03-' + 'abcdEFGH1234'.repeat(3), 'Anthropic key'],
		['AKIAABCDEFGHIJKLMNOP', 'AWS access key'],
		['API_TOKEN=Zx9Qw2Er7Ty1Ui8Op3As6Df4', 'secret assignment'],
		['xai-' + 'Qw3rTy7u'.repeat(4), 'xAI key'],
	];
	for (const [text, id] of hits) assert.equal(secretIn(text), id, text);
	for (const text of ['Fix the token refresh in auth.ts', 'TOKEN=${{ secrets.GH_TOKEN }}', 'password: hunter', 'see https://github.com/o/r/pull/1']) assert.equal(secretIn(text), undefined, text);
});

test('a remembered token is found even without a known shape', () => {
	const {log} = recordingLog();
	remember(new Token('weird-but-real-token-value'), log);
	assert.equal(secretIn('here: weird-but-real-token-value'), 'GitHub token');
});

test('refuseSecrets walks every string of a body, keys included, and never echoes the value', () => {
	const key = 'ghp_' + 'B'.repeat(36);
	assert.doesNotThrow(() => refuseSecrets({title: 'Fine', body: 'Plain text', labels: ['a']}));
	for (const body of [{body: key}, {labels: ['x', key]}, {deep: {er: {still: key}}}, {[key]: 1}]) {
		assert.throws(
			() => refuseSecrets(body),
			(e: Error & {kind?: string}) => e.kind === 'invalid' && /looks like it holds a secret \(GitHub token\)/.test(e.message) && !e.message.includes(key),
		);
	}
});
