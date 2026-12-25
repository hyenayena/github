# Token and data safety

Back to the [README](../README.md).

## How the token stays blind

**Where it lives.** Only in the account module, encrypted at rest. This module asks `host.credentials` for `github` accounts (`yena.json` declares `github: read`), so your grant (`account grant`, optionally limited to named accounts) decides what it sees. Every read is in account's audit log.

**When it is read.** Once per command run, for the chosen account only, never cached between runs, so a revoke, a disabled account or a new token applies at once. The value sits in a `Token` object's private field: `JSON.stringify`, `util.inspect`, string conversion and spreading all give `[github token]`. Its kind (classic, fine-grained…) is read from the prefix only.

**Where it goes.** Only into the `Authorization` header of requests to `https://api.github.com` (`src/client.ts`).

- Paths are checked before a URL is made: one leading `/`, no scheme or host, no `.`/`..` segments, no control characters or backslashes. The origin is checked after.
- The http client does not follow redirects. Within api.github.com they are followed here; elsewhere they are refused.
- The exception is Actions log downloads to GitHub's download hosts (`*.actions.githubusercontent.com`, `*.blob.core.windows.net`, `objects.githubusercontent.com`), fetched **without** the token.

**Never shown.** From the first read on, a log redactor masks every token read and every string shaped like a GitHub token. Command output and every error message pass the same scrub. Output never includes the token's length or a prefix beyond its kind.

**Never on a command line or in a child process.** No command takes a token. git runs only to read a checkout (`rev-parse`, `remote get-url`, `symbolic-ref`, `config --get yena.account`) with `core.fsmonitor=false`, no hooks, and only `PATH` and `HOME`.

## What is never sent

### Secrets in a request

Every string of a request body (keys included) is scanned before sending. The request is refused with `Not sent: the text looks like it holds a secret (<kind>)`, the value never echoed, when it holds:

- a token remembered in this process, or a private key block;
- a GitHub, AWS, Anthropic, OpenAI, xAI, Slack, Google, Stripe or npm key;
- a yena pairing code;
- a high-entropy `key=…`/`token: …` assignment.

### Files

`-F`, `--notes-file` and `--input` read only regular UTF-8 files up to 64 KiB, after `realpath`:

- **From:** `/workplace`, `/stage` or the temp dir (`os.tmpdir()`), never yena's data dir (every module's).
- **Never these names:** `.env*`, `.netrc`, `.npmrc`, `.pypirc`, `.pgpass`, `.git-credentials`, `credentials*`, `id_*`, `*.pem|key|p12|pfx|kdbx|jks|keystore|ovpn`.
- **Never inside:** `.git`, `.ssh`, `.gnupg`, `.aws`, `.docker`, `.kube`, `.config`, `.claude`, `.yena`, `.yenapi`.

### Endpoints closed to `github api`

Checked in `src/guard.ts` after decoding and lower-casing.

| Closed for | Endpoints |
|---|---|
| Any method | Authorizations, OAuth applications, GitHub App credentials, installation tokens; GraphQL; `/admin`; your keys, GPG and signing keys and e-mails; deploy keys; repository and organization webhooks; Actions, Dependabot, Codespaces and environment secrets; Actions variables; runner registration and JIT tokens; organization PAT and credential endpoints; repository transfer |
| Writes | The repository itself (delete, visibility); collaborators and invitations; organization settings, members and team access; organization and user repository creation; Actions permissions; branch protection, rulesets, Pages and environments; gists; your profile |

## Known risks

- In one process the credential channel is a guard and an audit point, not a hard boundary. The boundary against the model is the chat's policy and sandbox (the token is in this module's memory during a run).
- The secret scan is pattern-based: a secret without a known shape or high entropy (a short password) is not caught. Your confirmation of every line is the other layer.
