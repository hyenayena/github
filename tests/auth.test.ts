import assert from 'node:assert/strict';
import {beforeEach, test} from 'node:test';
import {signIn, usableAccounts} from '../src/auth.js';
import {forgetTokens} from '../src/secret.js';
import {fakeCredentials, recordingLog, TOKEN, TOKEN2} from './helpers.js';

beforeEach(() => forgetTokens());

const two = [
	{name: 'work', token: TOKEN, login: 'w'},
	{name: 'home', token: TOKEN2, login: 'h'},
	{name: 'off', token: TOKEN, disabled: true},
	{name: 'keyonly'},
];

test('usable accounts: a token set, not disabled', async () => {
	const {credentials} = fakeCredentials(two);
	assert.deepEqual((await usableAccounts(credentials)).map(a => a.name), ['work', 'home']);
});

test('the named account wins, then the repository’s, then the only one', async () => {
	const {log} = recordingLog();
	const {credentials, reads} = fakeCredentials(two);
	assert.equal((await signIn(credentials, log, {named: 'home', bound: 'work'})).account, 'home');
	assert.equal((await signIn(credentials, log, {bound: 'work'})).account, 'work');
	assert.deepEqual(reads, ['home.token', 'work.token'], 'only the chosen token is read');
	await assert.rejects(signIn(credentials, log, {}), /Several GitHub accounts \(work, home\): name one with --account/);
	const one = fakeCredentials([two[0]!]);
	const signed = await signIn(one.credentials, log, {});
	assert.equal(signed.account, 'work');
	assert.equal(signed.login, 'w');
	assert.ok(!JSON.stringify(signed).includes(TOKEN));
});

test('missing, disabled or keyless accounts, no access, no account module: clear messages, no value', async () => {
	const {log} = recordingLog();
	const {credentials} = fakeCredentials(two);
	await assert.rejects(signIn(credentials, log, {named: 'off'}), {message: /No GitHub account "off" with a token that this module may use\. See: account list github; account grants$/});
	await assert.rejects(signIn(credentials, log, {named: 'keyonly'}), /No GitHub account "keyonly"/);
	await assert.rejects(signIn(credentials, log, {bound: 'ghost'}), /the repository uses it: account which <dir>/);
	await assert.rejects(signIn(credentials, log, {named: '../x'}), /Invalid account name/);
	await assert.rejects(signIn(fakeCredentials([]).credentials, log, {}), /No GitHub account with a token.*account secret <name> token.*account grant github github --account <name>/);
	await assert.rejects(signIn(fakeCredentials(two, {denied: true}).credentials, log, {}), {message: /^The github module may not use GitHub accounts yet\. Allow it \(only you can, not an assistant\): account grant github github --account <name>$/});
	await assert.rejects(signIn(undefined, log, {}), /kept by the account module, which is not loaded/);
});

test('a token read is redacted in the log at once', async () => {
	const {log, redactors} = recordingLog();
	await signIn(fakeCredentials([two[0]!]).credentials, log, {});
	assert.equal(redactors.length, 1);
	assert.equal(redactors[0]!(`x ${TOKEN} y`), 'x [github token] y');
});
