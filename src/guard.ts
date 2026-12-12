import type {Method} from './client.js';

type Rule = {re: RegExp; writes?: true; why: string};

const R = '/repos/[^/]+/[^/]+';
const O = '/orgs/[^/]+';

// Endpoints `github api` never reaches: where tokens, keys and secrets are made or read, where a hook or a key
// would send data out or let someone in, and changes that widen who sees a repository. The website does these.
const RULES: Rule[] = [
	{re: /^\/authorizations(\/|$)/, why: 'tokens'},
	{re: /^\/applications\//, why: 'tokens'},
	{re: /^\/app(\/|$)/, why: 'GitHub App credentials'},
	{re: /^\/installation\/token/, why: 'tokens'},
	{re: /^\/graphql$/, why: 'GraphQL bypasses these checks'},
	{re: /^\/admin\//, why: 'administration'},
	{re: /^\/user\/(keys|gpg_keys|ssh_signing_keys)(\/|$)/, why: 'keys'},
	{re: /^\/user\/(emails|public_emails)(\/|$)/, why: 'personal data'},
	{re: /^\/user\/codespaces\/secrets/, why: 'secrets'},
	{re: /^\/user\/(migrations|interaction-limits|blocks)(\/|$)/, why: 'account settings'},
	{re: /^\/user$/, writes: true, why: 'account settings'},
	{re: new RegExp(`^${R}/keys(/|$)`), why: 'deploy keys'},
	{re: new RegExp(`^(${R}|${O})/hooks(/|$)`), why: 'webhooks'},
	{re: /\/(actions|dependabot|codespaces|agents)\/secrets(\/|$)/, why: 'secrets'},
	{re: /\/environments\/[^/]+\/secrets(\/|$)/, why: 'secrets'},
	{re: /\/actions\/variables(\/|$)/, why: 'Actions variables'},
	{re: /\/environments\/[^/]+\/variables(\/|$)/, why: 'Actions variables'},
	{re: /\/actions\/runners\/(registration-token|remove-token|generate-jitconfig)$/, why: 'runner tokens'},
	{re: new RegExp(`^${O}/(personal-access-token|credential-authorizations|migrations|security-managers)`), why: 'organization credentials'},
	{re: new RegExp(`^${R}$`), writes: true, why: 'deleting a repository or changing its visibility'},
	{re: new RegExp(`^${R}/transfer$`), why: 'transferring a repository'},
	{re: new RegExp(`^${R}/(collaborators|invitations)(/|$)`), writes: true, why: 'who has access'},
	{re: new RegExp(`^${O}(/(members|memberships|outside_collaborators|invitations|teams/[^/]+/(members|memberships|repos))(/|$)|$)`), writes: true, why: 'organization membership and settings'},
	{re: new RegExp(`^${O}/repos$`), writes: true, why: 'new repositories outside a command'},
	{re: /\/actions\/permissions(\/|$)/, writes: true, why: 'Actions permissions'},
	{re: /\/branches\/[^/]+\/protection(\/|$)/, writes: true, why: 'branch protection'},
	{re: /\/rulesets(\/|$)/, writes: true, why: 'rulesets'},
	{re: /\/(pages|environments)(\/|$)/, writes: true, why: 'publishing and environments'},
	{re: /^\/gists(\/|$)/, writes: true, why: 'gists (a way to publish anything)'},
	{re: /^\/user\/(repos|orgs)$/, writes: true, why: 'new repositories outside a command'},
];

/** Throws when `github api` must not reach the path with this method. */
export function checkApiPath(method: Method, pathname: string): void {
	let path: string;
	try {
		path = decodeURIComponent(pathname).toLowerCase().replace(/\/+$/, '') || '/';
	} catch {
		throw Object.assign(new Error('The path has a malformed escape'), {kind: 'invalid'});
	}
	const write = method !== 'GET';
	for (const rule of RULES) {
		if (rule.writes && !write) continue;
		if (rule.re.test(path)) {
			throw Object.assign(new Error(`github api does not reach this endpoint (${rule.why}); use GitHub's website for it`), {kind: 'invalid'});
		}
	}
}
