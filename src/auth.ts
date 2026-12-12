import type {CredentialAccount, Credentials, Logger} from '../../../src/api.js';
import {remember, Token} from './secret.js';

export const KIND = 'github';
const FIELD = 'token';
const NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const GRANT = 'Allow it (only you can, not an assistant): account grant github github --account <name>';

const fail = (kind: 'not-found' | 'invalid' | 'failed', message: string) => Object.assign(new Error(message), {kind});
const isAccessError = (err: unknown): boolean => (err as {code?: unknown} | null)?.code === 'CREDENTIAL_ACCESS';

export type Signed = {account: string; login?: string; token: Token};

/** The GitHub accounts this module may use (the user's grant decides which), with a token set and not disabled. */
export async function usableAccounts(credentials: Credentials | undefined): Promise<CredentialAccount[]> {
	if (!credentials?.available()) throw fail('failed', 'GitHub tokens are kept by the account module, which is not loaded');
	try {
		return (await credentials.list(KIND)).filter(a => !a.disabled && a.secrets.includes(FIELD));
	} catch (err) {
		if (isAccessError(err)) throw fail('failed', `The github module may not use GitHub accounts yet. ${GRANT}`);
		throw err;
	}
}

/**
 * The account to act as: the one named, else the repository's (`account use`), else the only one there is.
 * The token is read for this run only and never kept between runs, so a revoke or a new token applies at once.
 */
export async function signIn(credentials: Credentials | undefined, log: Logger, wanted: {named?: string; bound?: string}): Promise<Signed> {
	const accounts = await usableAccounts(credentials);
	const name = wanted.named ?? wanted.bound;
	let account: CredentialAccount | undefined;
	if (name !== undefined) {
		if (!NAME.test(name)) throw fail('invalid', `Invalid account name "${name.slice(0, 40)}"`);
		account = accounts.find(a => a.name === name);
		if (!account) {
			const how = wanted.named !== undefined ? '' : ' (the repository uses it: account which <dir>)';
			throw fail('not-found', `No GitHub account "${name}" with a token that this module may use${how}. See: account list github; account grants`);
		}
	} else if (accounts.length === 1) {
		account = accounts[0]!;
	} else if (accounts.length === 0) {
		throw fail('not-found', 'No GitHub account with a token that this module may use. Add one: account add <name> --no-ssh, then account secret <name> token; then ' + GRANT);
	} else {
		throw fail('invalid', `Several GitHub accounts (${accounts.map(a => a.name).join(', ')}): name one with --account, or bind the repository: account use <name> <dir>`);
	}
	let value: string | undefined;
	try {
		value = await credentials!.read(account.name, FIELD);
	} catch (err) {
		if (isAccessError(err)) throw fail('failed', `The github module may not use account "${account.name}". ${GRANT}`);
		throw err;
	}
	if (value === undefined || value === '') throw fail('not-found', `Account "${account.name}" has no token. Set it (only you type it): account secret ${account.name} token`);
	const token = new Token(value);
	remember(token, log);
	return {account: account.name, ...(account.fields['login'] && {login: account.fields['login']}), token};
}
