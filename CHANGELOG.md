# Changelog

All notable changes to the ZnVault CLI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [8.1.0] - 2026-12-30

- Follow an in-flight refresh across CLI processes. Preserve a remembered session on a rejected replacement password or abandoned phone prompt.
- Support one S256 PKCE authorization over private IPC. When Vault requires MFA, ask for a scoped iPhone decision without replacing an active Vault session. Each phone request still requires terminal confirmation.

## [8.0.1] - 2026-12-30

### Security

- Require explicit terminal confirmation before each iPhone push. Unattended commands can still use valid sessions and refresh tokens. When human approval is needed, scripts must stop and let the operator run `znvault login --recover` in a terminal before retrying.

## [8.0.0] - 2026-12-05

### Added

- Pair an iPhone from `znvault device enroll-iphone` using the Vault pairing QR, code comparison, and Authenticator biometrics.
- Send one approval to all eligible iPhones from `znvault login --iphone` and complete the password login after the first valid approval. Preserve the prior session and recovery binding until the new request is approved.

### Changed

- `unseal --iphone` for crypto and `user-sealed approve --iphone` send a grouped request by default. This default requires Vault 1.91.0 or later. To direct an approval to one phone, use `--iphone-device <id>`. Root unseal uses one selected phone.

## [7.2.1] - 2026-11-20

### Fixed

- Preserve the current session and remembered iPhone when QR or recovery
  capability checks fail before a replacement attempt starts. Validate origin,
  installation, event support and remember policy before retiring a binding.
- Bind retirement and replacement to the exact initiating authentication
  generation, and commit remember preferences only after admission.
- Report missing local login separately from human-session eligibility during
  session-approval commands. Existing token and approval lifetimes are unchanged.

## [7.2.0] - Unreleased

### Added

- Manage selective KMS replication, historical-version metadata, bilateral literal
  alias-prefix rules and inventory status through the existing authenticated CLI.
- Reuse named profiles and existing local grants; metadata commands do not export
  cryptographic key material. KMS linking commands require a ready Vault 1.86.0
  installation with the corresponding negotiated capabilities.

### Fixed

- Update only the locked production `fast-uri` dependency from 3.1.6 to 3.1.9
  to address URI normalization and authority-validation security advisories.

### Compatibility

- Existing authentication, recovery credential decoding and command routing remain
  unchanged. Node.js >=24.22.1 and the existing Vault >=1.84.0 event requirement
  for QR/iPhone authentication are preserved.
- Replication controls retain their server-side permissions and consent. Receiving
  keys grants no automatic destination use or application failover.

## [7.1.1] - 2026-11-06

### Fixed

- Assisted Archon backup recovery accepts native credential/password key records
  with an optional username for exact current and historical versions. Secret
  binding, fingerprint, TLS and native authorization checks remain enforced;
  unexpected fields and reference-resolved values are rejected.

## [7.1.0] - 2026-11-06

### Added

- `superadmin rootkey wrap --provider trust-root --operation-id <uuid>` carries
  the persisted public operation identifier across retries. Validate public
  receipts and redact untrusted Trust Root errors before printing.
- Existing provider commands and automatic local/API selection retain their behavior.
- Root-key status reports stale provider-event observations. The new UUID option
  is required from7.1.0; published7.0 packages retain their verification contract.

## [7.0.0] - 2026-11-05

### Changed

- **Breaking:** QR sign-in, iPhone session approvals and remembered CLI recovery now wait on
  authenticated POST SSE hints. Protected status reads occur only for real
  changed revisions, with no idle refresh or polling fallback. The Vault server
  must be >=1.84.0 and advertise `waitEvents` v1; older or disconnected servers require an
  explicit retry or password/TOTP alternative. Install backend support on every
  node first; upgrading only the CLI breaks these flows against older servers.
  Polling fallback is prohibited by owner policy.
- Concurrent recovery followers watch configuration replacement and lock
  release events. They never take over or push again. A crashed owner without
  a release event leaves followers waiting until cancellation or the original
  deadline, replacing the former stale-lock discovery timeout.
- Preserve the original attempt deadlines, TLS/SPKI and named-profile fences,
  separate unseal/User-Sealed approvals, and single-use completion semantics.
  The Node.js runtime floor remains 24.22.1.

## [6.0.1] - 2026-11-05

### Fixed

- When the primary User-Sealed key is unavailable, approval guidance includes
  fresh QR or browser sign-in with an explicitly enabled iPhone, alongside
  password and linked PRF passkeys. The earlier intermittent failure has not
  been reproduced; this corrects the guidance without changing authentication.

## [6.0.0] - 2026-11-04

### Fixed

- Reject duplicate or non-string names and incomplete prepared recovery fixture
  sets before creating or copying the verification destination.
- Refresh the pinned recovery core to clear helper-owned unwrap DEK, companion
  plaintext and validation buffers on success/failure, and reject non-string
  historical reference buckets. Valid envelopes, legacy references and caller
  buffer ownership are unchanged.

### Added

- Isolated offline `recovery inspect` for public JSON metadata and structural
  ARCN1 headers, explicitly unauthenticated.
- Complete local `recovery verify` / `extract`, repeated protected key files,
  whole-set private staging and exclusive output publication, native bounded
  gzip/zstd codecs, and explicit HTTPS read-only exact-version S3 transport.
- Explicit custodied-selection loading with bounded stable file reads and the
  exact reviewed Archon recovery source snapshot with checked provenance.

### Changed

- **Breaking:** raise the Node.js runtime floor from 20.0.0 to 24.22.1, dropping
  Node 20/22 support. This selects the next major candidate, 6.0.0, rather than
  reusing the 5.8.1 patch identity. Upgrade Node before installing 6.0.x.
  CI checks 24.22.1 and 26. The npm tarball is not an offline installer.
- Ordinary CLI initialization moved behind the early offline selector, preserving
  connected login, secrets, superadmin and existing direct-database semantics.

## [5.8.0] - 2026-10-31

### Changed

- Interactive `login` offers iPhone QR, browser or password. QR automatically
  requests the existing signed 30-day recovery consent when the Vault supports
  it, without a separate activation flag. Explicit methods and scripts retain
  their behavior; `CI=1` and `CI=true` do not open the picker.
- `login --qr --no-remember-iphone` persists opt-out per profile; the existing
  `--remember-iphone` explicitly re-enables it and requires server support.
  Preference changes participate in the existing profile transaction/fences.
- Recovery shows a large ASCII comparison number on wide terminal stderr,
  keeping compact logs and JSON/raw stdout intact. Reuses the same app,
  approvals, grant lifecycle and absolute deadline; no server/app update.

## [5.7.0] - 2026-10-31

### Changed

- Ordinary commands can recover an opted-in CLI session through the paired
  iPhone after ordinary refresh fails, including agents and noninteractive
  terminals. Recovery still requires number matching and biometrics, keeps
  the original 30-day deadline and leaves unseal/User-Sealed approvals separate.
- Approval progress uses stderr, preserving raw and JSON stdout. Concurrent
  processes share the existing recovery lock; uncertain writes are not replayed.
- Unseal and User-Sealed instructions support biometric approval and retain
  the comparison number as compatibility help for an older app.

### Fixed

- Never resend a refresh token already marked as presented. Retain generation,
  profile and TLS fences during recovery and preserve structured failure details.

## [5.6.0] - 2026-10-30

### Added

- Explicit 30-day iPhone recovery: opt in with `login --qr --remember-iphone`,
  then use `login --recover` in a terminal. Reuse the paired phone, Mobile MFA,
  PKCE and existing session authority; never auto-push or extend the original
  deadline. Recovery does not restore User-Sealed keys or access approvals.
- `superadmin cli-recovery status|enable|disable` with required expected epochs
  for configuration changes.

### Fixed

- Fence login/refresh completion with profile generations and preserve recovery
  grants through ordinary refresh/metadata writes. Retire grants before replacing
  or deleting profiles, retain pending retirement safely when offline, and never
  copy recovery capabilities to another profile.


- Preserve actionable User-Sealed access denials in TOTP commands: distinguish
  a missing primary unlock, the independent approval window and crypto unseal.
  Point each remedy at the initiating profile without reflecting secret values
  or server error payloads. Unknown denials remain generic; no automatic approval
  or retry is introduced.

## [5.5.0] - 2026-10-29

### Added

- Terminal QR sign-in with `znvault login --qr`: scan with an already paired,
  device-sign-in-enabled iPhone and approve with biometrics without opening a
  browser. Reuses Vault's device-login/session authority and key envelope;
  unseal and User-Sealed approvals remain independent.
- Pin the initiating profile and authentication snapshot through completion and
  the locked credential write. Denial, cancellation, expiry, inconsistent
  transfers and uncertain completion never overwrite another login or replay
  completion. Display only the public locator, with a full quiet zone and
  terminal-size checks; retain password and browser login.

## [5.4.0] - 2026-10-27

### Added

- Explicit iPhone administrative unseal and User-Sealed iPhone/TOTP approval,
  status and closure in the initiating HUMAN profile/family. User-Sealed needs
  its existing primary unlock and uses a separate15-minute approval window.
- Root/crypto status and scoped closure, including `seal --scope all`.
  Retain legacy API-key crypto status/closure and OTP/device/auto-unseal.

### Fixed

- Prevent approval replay after401 and refresh writes into a replaced login.
  Resolve a lost completion response using the actual window. SIGINT cancels
  pending phone requests; JSON output excludes private claimants and tokens.
- Explain the explicit approval command when User-Sealed access needs its
  additional factor. No automatic retry of secret mutations.

## [5.3.3] - 2026-10-26

### Fixed

- Explain password or linked passkey unlock in User-Sealed decrypt and grant
  guidance. Passkey decryption requires a compatible browser, prior setup on
  that Vault and server1.78.0 with its session protocol enabled.
- Verify opaque passkey-session tokens through browser PKCE, refresh and decrypt
  while retaining independent profile credentials. CLI transport is unchanged.

## [5.3.2] - 2026-10-26

### Fixed

- Keep tenant commands working when Vault redirects superadmin management to
  `/v1/superadmin/tenants`. Follow exactly one HTTP 307 on the same origin with
  the same tenant path, query, method, body and authentication. Ordinary tenant
  calls continue to use their JWT-scoped routes.
- Reject unsupported, external, altered-target and repeated HTTP redirects
  instead of reporting an empty successful response.

## [5.3.1] - 2026-10-25

### Fixed

- Show configured Vault links and read-only replica states in secret list/get while preserving raw JSON and metadata-only requests.

## [5.3.0] - 2026-10-25

### Added

- Native `secret totp import/code/remove` for standalone or attached authenticators, with masked/stdin import and existing User-Sealed protection/grants.

### Fixed

- Preserve complete raw payloads, reference expressions and attached TOTP through update/rotate/patch, with mandatory version checks. Keep seeds outside editors, diffs, argv and error output.

### Compatibility

- Read-modify-write commands require Vault 1.77.0 conditional value routes. Upgrade the server first; a 404 fails without falling back to an unguarded write.

## [Unreleased]

## [5.2.0] - 2026-10-24

### Added

- Explicit one-way Vault linking administration and tenant consent with named,
  password-authenticated profiles, metadata-only status and protected key input.
- Per-secret replication controls and explicit User-Sealed remote human grants,
  key fingerprints and revocations. Existing local grant commands are unchanged
  unless `--link` is supplied.
- Destination-local transport revocation with an explicit retry request ID;
  retained copies and grants survive stopping the transport.

## [5.1.3] - 2026-09-07

### Fixed

- Send the current access token as an optional same-family proof during refresh
  so a still-live password-authenticated User-Sealed session is retained after
  automatic token rotation.
- Print an actionable username/password or web-login hint when the server
  returns `SECRET_REQUIRES_USER_SESSION`.

## [5.1.2] - 2026-09-06

### Fixed

- `plugin update` and `plugin info` now treat a registry version as an update
  only when it has higher SemVer precedence, preventing a newer local plugin
  from being downgraded to an older npm `latest` tag.

## [5.1.1] - 2026-09-05

### Added

- `znvault secret decrypt <id-or-alias> --version <number>` decrypts a retained
  historical version through the same User-Sealed session and grant boundary as
  the current value. Historical values do not support reference resolution.

### Fixed

- Global `--url`, `--insecure`, and TLS pin overrides now reach every lazily
  created API client, including `status`, health, cluster, and lockdown calls.
- `login --web` uses the effective CLI URL, the canonical `/cli-auth/` route,
  and the package version instead of a stale hard-coded client version.
- Structured server error codes such as `SECRET_REQUIRES_USER_SESSION` are
  preserved and rendered by the CLI instead of being reduced to generic HTTP
  status text.

## [5.1.0] - 2026-09-05

### Added

- `znvault secret protection <id-or-alias> --protection user-session|standard`
  performs the dedicated cryptographic conversion without putting secret
  plaintext in arguments, files, output, or receipts.
- `--history preserve|delete` preserves and re-encrypts retained versions by
  default or deletes them only after explicit confirmation. Converting to
  Standard also requires confirmation because normal policy may then permit
  API-key and service-account reads.
- `--grant-user`, `--root-recovery`, `--yes`, JSON output, completions, and
  command tests cover the full conversion contract.

## [5.0.0] - 2026-09-05

### Breaking changes

- Local PostgreSQL mode requires explicit `--local` or `ZNVAULT_LOCAL=1`;
  exporting DATABASE_URL alone no longer changes ordinary commands from API
  mode to direct DB access. Emergency operations retain their explicit DB path.
- Remove `superadmin lmk ceremony` and `superadmin lmk escrow snapshot`.
  Creation/custody ceremonies belong to zn-trust-root. Legacy escrow `verify`
  and `restore` remain available for existing artifacts.
- `superadmin lmk preflight` uses the authenticated server snapshot API rather
  than opening PostgreSQL. It requires a compatible server and superadmin
  credentials; the server records an audit event outside the read-only snapshot.

### Preserved compatibility

- User-Sealed create/update, grants, revocation and root-recovery workflows from
  4.25.0 remain; no change to secret payloads or server migrations.
- Emergency DR permit lookup, recovery fences and existing escrow restore
  readers remain; this release does not activate or commission DR/Trust.

### Release engineering

- Align VERSION with package and lockfile metadata; clean dist before packing
  to prevent removed ceremony modules leaking into npm artifacts.
- Gate publication on the complete CI suite and matching tag/main SHA; install
  and smoke-test the exact tarball before publishing it with provenance.
- Keep machine-specific Claude permissions out of Git and document independent
  repository paths under ~/Drive/vault.

## [4.24.6] - 2026-09-02

### Added

- `whoami --server --json` verifies the active profile's current identity
  against `/auth/me` and emits a bounded identity receipt for recovery-fence
  supervisors, including the effective server origin and TLS pin, instead of
  trusting cached local profile metadata.
- `--tls-spki-sha256` pins the reviewed server public key while retaining
  normal certificate-chain and hostname verification; it cannot be combined
  with insecure transport.

## [4.24.4] - 2026-08-29

### Added

- `dynasec permit lookup` performs a strict read-only lookup by
  `Idempotency-Key`, allowing an interrupted recovery supervisor to distinguish
  a lost issue response from a permit that was never issued without creating
  new authority.

### Fixed

- Recovery fence and permit wire types now include the pinned connection target
  identity plus authoritative `openedAt`/`createdAt` timestamps used to verify
  exact server-side expiry windows.

## [4.24.1] - 2026-08-28

### Fixed

- Dynamic-secret role and connection deletion now surfaces retained-lease
  conflicts without suggesting that `--force` bypasses the server's 90-day
  ownership and audit retention boundary.
- Lease output recognises the fail-closed `UNKNOWN` ownership state and warns
  operators instead of presenting it as an ordinary revocable credential.

## [4.23.0] - 2026-08-24

Escrow ceremony work: the receipt stops publishing a raw digest of the root
key, the ceremony no longer has to run on a machine that holds the cleartext
key, and the isolated-restore drill gains gates that a healthy-looking failure
cannot pass.

### Security

- **The escrow receipt publishes `kcv1:`, never the raw SHA-256 of the
  bootstrap key.** The receipt is the one artefact of the procedure that leaves
  the datacentre — an auditor, a drill log, a ticket — and a full untruncated
  digest of the root key written into it is a verification oracle: any future
  partial exposure of the key becomes confirmable against an archived document,
  by anyone holding it, for as long as it exists. The truncated KCV answers the
  only question a receipt needs to answer and matches what every node publishes
  on `/v1/health`. The on-disk bundle format is unchanged.

  **Breaking for scripts** that parse the `BSK fingerprint` field of
  `lmk escrow snapshot|verify|restore` output, including `--json`. The value
  changes from 64 hex characters to `kcv1:` plus 32.

### Added

- `lmk escrow snapshot --from-provider sentinel` — source the bootstrap key
  from the Archon Sentinel appliance over mTLS instead of a cleartext file.
  Two consequences: the ceremony can run on a dedicated host that stores
  nothing, and escrow stays possible after `lmk.bin` is retired from the fleet,
  which until now would have permanently ended the ability to take another
  snapshot. The key returned by the appliance is checked against the KCV
  PostgreSQL recorded at wrap time before anything is built around it.
- `lmk restore-drill pre|post` — gates for an isolated restore drill. A vault
  started against an empty database does not fail: it mints a new LMK and
  reports a healthy start with a root-key fingerprint that matches the escrow
  bundle. These read state and compare it against the bundle, never an exit
  code or an HTTP status.
- `lmk preflight` — read-only inventory of the key hierarchy with pass/fail
  gates, in a `REPEATABLE READ READ ONLY` transaction. Writes nothing, and goes
  to PostgreSQL directly because the superadmin root-key endpoints each write an
  audit row.
- `computeBskKcv` / `isBskKcv`, pinned to frozen golden vectors shared with the
  vault server so the two implementations cannot drift silently apart.


## [4.22.1] - 2026-08-24

### Security

- Dependency refresh clearing all 15 npm audit findings (2 critical, 11 high,
  2 moderate) with no major-version jumps. Runtime: `ws` 8.21.3 (high, direct),
  `yaml` 2.9.0 (stack overflow via nested collections), `pg` 8.23.0. Dev chain:
  `vitest`/`@vitest/coverage-v8` 4.1.11 (critical advisories via vite/rollup),
  `typescript-eslint` 8.67, plus transitive fixes (brace-expansion, fast-uri,
  js-yaml, minimatch, nanoid, picomatch, postcss). `npm audit`: 0 findings.

### Changed

- Updated typescript-eslint flagged 8 now-redundant type assertions (the typed
  client facade made them unnecessary); removed them and the type imports and
  local response interfaces they alone justified.

## [4.22.0] - 2026-08-23

### Added

- `secret decrypt --raw` prints **only the value** — no metadata, nothing else on
  stdout — so it can be injected directly: `export API_KEY=$(znvault secret
  decrypt web/api-key --raw)`. `--field <name>` selects one field of a
  multi-field secret (credential `password`, a key-value entry, a keypair's
  `privateKey`) and implies `--raw`. Strings are printed verbatim, file-based
  secrets / file-shaped fields as decoded bytes (`--raw > key.pem`), anything
  else as compact JSON; a trailing newline is added only when stdout is a TTY.
  `--raw -o <file>` writes the exact value to the file. Multi-field secrets
  without `--field`, unknown fields, and `--raw --json` fail closed with exit 1.

### Fixed

- The per-command profile banner (`[znvault vX] [profile: … -> …]`) is no longer
  printed on stdout when a command runs with `--json` (or the new `--raw`/
  `--field`). Previously `znvault … --json | jq` failed unless `-q` was added,
  because the banner preceded the JSON document. The skip rule lives in
  `src/lib/banner-policy.ts` (unit-tested) alongside the existing completion and
  `ssh forward --print-port` cases.

## [4.20.0] - 2026-08-20

### Added

- `secret create --data-stdin` accepts a bounded JSON object from piped stdin,
  keeping credential values out of argv and regular staging files. It rejects
  terminal input, payloads above 1 MiB, non-object JSON and combinations with
  any other data-bearing create option.

## [4.16.0] - 2026-07-10

### Changed — ZincApp identity banner

- The `znvault` startup banner gradient now uses the ZincApp brand palette
  (lima `#B8E830` → green `#1F9E63`), replacing the legacy blue→purple gradient.
  Success/warning/danger gradients are unchanged (semantic colors).

## [4.15.4] - 2026-07-07

### Added — reference-metadata display + `secret can-decrypt` preflight

- `secret get` now shows a **References** row (`link secret` / `enabled · has tokens` /
  `enabled · no tokens yet`) derived from the server's new `/meta` fields, plus reference tips.
  The previously-empty `Created At` / `Updated At` now populate (the server `/meta` endpoint now
  emits camelCase timestamps + `subType` / `hasReferences` / `referencesEnabled`).
- `secret can-decrypt <alias> [--as-api-key <id> | --as-user <id>] [--json]` — a preflight that
  reports whether an identity could decrypt a secret across its full reference graph, with verdicts
  `allowed` / `denied` / `conditional` / `indeterminate`. Self-check needs `secret:read:metadata`;
  simulating another identity requires the strict, admin-granted `secret:simulate-access`.
  `--as-api-key` and `--as-user` are mutually exclusive.

> Requires the matching server release (the `/meta` reference fields and
> `POST /v1/secrets/:id/can-decrypt`). Against an un-upgraded server, `can-decrypt` returns a
> clean "endpoint not available" error and `get` shows no References row.

## [4.15.3] - 2026-07-06

### Added — Secret References authoring (`--link`, `--enable-references`, `--no-resolve`)

- `secret create --link <alias> [--link-field <path>]` — construct a link secret
  (`subType: 'link'`, `data: { ref, field? }`); rejects conflicting data-bearing flags.
- `secret create --enable-references` and `secret update --enable-references` /
  `--no-enable-references` — opt a secret in/out of `${ref:...}` resolution (sticky opt-in).
- `secret decrypt --no-resolve` — return the raw, unresolved template/pointer (`?resolve=false`),
  plus `resolvedFrom` / `resolved` provenance in the output.

### Fixed

- `secret update` / `rotate` / `patch` interactive pre-fetch now uses `?resolve=false`, so editing
  a reference secret never bakes a resolved snapshot over its template.

## [4.15.2] - 2026-07-04

### Fixed

- Green CI: resolved lint errors and a flaky cross-process refresh-lock test.

## [4.15.1] - 2026-07-04

### Documentation

- Documented the `znvault migration apply/status` command in the README and CLAUDE.md.

## [4.15.0] - 2026-07-04

### Added — `znvault migration apply/status` command

- `znvault migration apply <config.json>` — apply pending schema migrations for each phase in a
  JSON config, via `@zincapp/znvault-migrate`. Mints a dynamic-secrets lease per phase, connects
  to MySQL, runs migrations, and **always** revokes the lease (even on failure).
- `znvault migration status <config.json>` — read-only; prints pending/applied/reconcile counts
  per phase (mints its own short-lived lease, runs `MigrationRunner.status()`, always revokes).
- The `<config.json>` MigrationConfig may be a single object or an array of phase objects. MySQL
  only — an `"engine": "postgres"` config is rejected at validation (PostgreSQL is deferred).

## [4.14.0] - 2026-07-03

### Removed — `dynasec routines apply/get/bundles` command (server Phase 2)

- Removed the `znvault dynasec routines {apply,get,bundles}` command. The migration bundle-apply
  route was retired server-side (Phase 2 scaffolding cutover); the routine bundle is now applied
  by the S1 connection provisioner, not via a standalone command. Dangling help strings reworded.

## [4.13.1] - 2026-07-02

### Fixed — `self-update` now applies plugin major upgrades

- `znvault self-update` ran `npm update` in the plugins directory, which is bounded by the
  semver range recorded there (a caret `^1.x`) and therefore **could not cross a major version**
  (e.g. `@zincapp/znvault-plugin-payara` 1.28.3 → 2.0.0). npm exited 0 having changed nothing,
  and the command reported a **false** `✔ Plugins updated successfully!` while the old version
  was still installed. It now runs `npm install <pkg>@latest` (matching `znvault plugin update`),
  so major plugin releases are actually applied.
- `self-update` now **verifies the installed version on disk** after updating: a plugin left
  behind is surfaced as `! <name>: still <v> (expected <t>) — run 'znvault plugin update <name>'`
  and the spinner warns instead of falsely claiming success.

## [4.13.0] - 2026-07-02

### Added — dynamic-secrets role templates (server S2)

- `znvault dynasec role create <connection-id> --name <name> --template <name> [--template-version <n>]`
  — create a dynamic-secrets role from a vetted, server-side template instead of hand-written SQL.
  MySQL: `readonly`/`readwrite`/`ddl`/`migrate`; PostgreSQL: `readonly`/`readwrite`.
- `znvault dynasec templates list [--engine mysql|postgresql]` and
  `znvault dynasec templates get <engine>/<name>/<version>` — browse the fixed template catalog.
- Raw `--creation-statements`/`--revocation-statements` remain as an escape hatch; the server now
  requires the `dynamic-secrets:roles:write-raw` permission for raw mode (actionable CLI error).

## [4.12.0] - 2026-07-01

### Added — one-shot connection provisioning (server S1)

- `znvault dynasec connection provision <name> --type mysql|postgresql --root-file <path>` — provision
  a connection end-to-end from a transient root credential (least-priv sub-accounts + connection +
  optional MySQL routine bundle). Root via `--root-file` or masked prompt, never an inline flag.
- `znvault dynasec connection rotate-admin <connection-id>` — deliberate admin-password rotation.
- HttpClient now surfaces the server's error-body `steps` array on 4xx/5xx provision failures.

> Releases 4.1.0–4.11.0 (2026-05 to 2026-07) are not individually itemized here; see git history.

## [4.0.0] - 2026-05-18

### Breaking changes — tenant isolation hardening

All cross-tenant and system-level operations now live under a single
`znvault superadmin <…>` namespace. The top-level `--tenant` flag is gone
from every tenant-facing command — superadmins must scope cross-tenant
operations explicitly through the new namespace.

#### Moved entirely under `superadmin` (no longer at top level)

| Old | New |
|-----|-----|
| `znvault tenant <…>` | `znvault superadmin tenant <…>` |
| `znvault cluster <…>` | `znvault superadmin cluster <…>` |
| `znvault lockdown <…>` | `znvault superadmin lockdown <…>` |
| `znvault lmk <…>` | `znvault superadmin lmk <…>` |
| `znvault backup <…>` | `znvault superadmin backup <…>` |

#### Superadmin account management renamed

| Old | New |
|-----|-----|
| `znvault superadmin list` | `znvault superadmin accounts list` |
| `znvault superadmin create` | `znvault superadmin accounts create` |
| `znvault superadmin reset-password` | `znvault superadmin accounts reset-password` |
| `znvault superadmin unlock` | `znvault superadmin accounts unlock` |
| `znvault superadmin disable` | `znvault superadmin accounts disable` |
| `znvault superadmin enable` | `znvault superadmin accounts enable` |

#### Dual-purpose groups: `--tenant` removed at top level

For these groups, the top-level command keeps working for the caller's own
tenant (no `--tenant` accepted). The same group is also registered under
`znvault superadmin <group>` where `--tenant` is accepted for cross-tenant
or system-scoped operations:

- `advisor` (audit, suggest — `rules` stays tenant-only; `llm` moved to
  `superadmin advisor llm` entirely)
- `agent` (only `token-*`, `remote-*`, and `direct-update-all` are
  mirrored under superadmin; other agent subcommands remain tenant-only)
- `apikey` (all except `self` / `self-rotate` — those stay tenant-only)
- `audit`, `group`, `host`, `kms`, `policy`, `quarantine`, `role`, `sso`,
  `ssh`, `user`

`quarantine config` semantics:
  - `znvault quarantine config` — caller's own tenant config (no flag).
  - `znvault superadmin quarantine config` — system (null-tenant) config.
  - `znvault superadmin quarantine config --tenant X` — tenant X's config.

#### Context-aware help

The `superadmin` group is hidden from `znvault --help` for non-superadmin
profiles (mirrors the existing per-command `superadminDesc` marker).

### Internal

- New `src/lib/command-context.ts` module exposes
  `withRegisterContext` / `applyTenantContextPatch` which gate the
  `--tenant` option globally on Commander's prototype based on the active
  registration context. Sub-files in modularized command groups
  (`kms/`, `host/`, `sso/`, `ssh/`, `agent/`, `apikey/`) keep their
  existing `.option('--tenant <id>', …)` calls untouched — the patch makes
  those calls no-ops when the active context is `tenant`.
- All `registerXxxCommands` for dual-purpose groups now accept an optional
  `{ context: 'tenant' | 'superadmin' }` second argument.

## [2.2.0] - 2026-01-04

### Added

- **Interactive TUI Dashboard** - New `znvault tui` command with real-time monitoring
  - Live health status display
  - Security overview with threat level indicator
  - Keyboard navigation (1-4 for screens, r to refresh, q to quit)
  - Configurable refresh interval (`--refresh <ms>`)
  - Multiple screens: Dashboard, Secrets, Audit, Cluster

- **Auto-Update System** - Automatic update notifications
  - Background update check on CLI startup (24-hour cache)
  - `znvault self-update` command for one-command updates
  - `znvault version` shows current version with update check
  - Disable with `ZNVAULT_NO_UPDATE_CHECK=true`

- **Plain Text Output Mode** - CI/automation friendly output
  - Automatic detection of non-interactive environments
  - `--plain` global flag for manual override
  - `ZNVAULT_PLAIN_OUTPUT=true` environment variable
  - All commands support both TUI and plain modes

- **Enhanced Visual Output** - Improved terminal UI
  - ASCII art banner on startup
  - Bordered status boxes for health and cluster info
  - Color-coded status indicators
  - Gradient text effects for branding

- **New TUI Components**
  - `Table` - Rich bordered tables with auto-sizing columns
  - `List` - Key-value pair displays
  - `Card` - Bordered information cards
  - `StatusIndicator` - Status dots with labels
  - `ProgressBar` - Visual progress display

### Changed

- All output functions are now mode-aware (TUI vs plain)
- Health command uses visual status boxes
- Cluster status uses enhanced node display

### Dependencies

- Added `ink` and `react` for TUI rendering
- Added `boxen`, `figlet`, `gradient-string` for visual enhancements

## [2.1.0] - 2025-12-XX

### Added

- Multi-profile support for managing multiple vault connections
- Certificate agent with WebSocket-based real-time updates
- Permissions management commands
- Role management commands
- Notification configuration commands

### Changed

- Improved error handling and messages
- Enhanced table formatting

## [2.0.0] - 2025-XX-XX

### Added

- Initial release of the redesigned CLI
- Commander-based command structure
- Support for API mode and local mode
- JWT and API key authentication
- Full tenant, user, secret, and KMS management
- Audit log viewing
- Emergency operations for on-node recovery
