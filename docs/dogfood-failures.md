# CairnCI dogfood failure log

Failures found while adopting CairnCI as a real consumer pipeline, recorded per the
project rule: **a consumer must be able to fit CairnCI to their intended design through
configuration alone.** If configuration cannot express the design, that is a product
defect to review — not something to fix by editing CairnCI's code in place.

Context: wiring `noraa-consulting/SalesforceGameCenter` (private, GitHub Free org; formerly
`Fossiltalk/SalesforceGameCenter`) to `CairnCI-Public@v1.3.0`
with a self-hosted runner. Opened 2026-12-07.

---

## F1 — `org-mode: scratch` is documented but does not exist (BLOCKER, severity: high)

**Intended design.** Validate pull requests against an **ephemeral scratch org** created
from a Dev Hub, rather than check-only validation against a long-lived org. This is a
first-class documented CairnCI feature and the configuration the consumer explicitly
chose.

**What configuration promises.** `docs/consumer-setup.md` (public and internal):

- `:211-214` — "`org-mode: scratch` on the **validate** caller to instead spin up an
  **ephemeral** [scratch org] ... requires a `DEVHUB_SFDX_AUTH_URL` secret (a Dev Hub
  auth URL) and a scratch definition file (`scratch-def-file`, default
  `config/project-scratch-def.json`)"
- `:276` — input table row: `org-mode` | `auth-url` (validate only) | "`auth-url` or
  `scratch` (create/delete an ephemeral scratch org from a Dev Hub)"
- `:277` — input table row: `scratch-def-file`
- `CHANGELOG.md:336-338` — lists the capability under v1.0.0 "Added"

**What the code actually ships.** Verified directly against the published remote, not a
local clone:

```
gh api repos/Fossiltalk/CairnCI-Public/contents/.github/workflows/sf-validate.yml?ref=v1
gh api repos/Fossiltalk/CairnCI-Public/contents/.github/workflows/sf-validate.yml?ref=v1.3.0
```

Both refs declare exactly 15 `workflow_call` inputs:

    environment, runs-on, node-version, sf-cli-version, sgd-version, config-file,
    source-dir, delta, test-level, tests, wait, min-coverage, rule-deploy,
    allow-destructive-changes, extensions-config-file

`org-mode`, `scratch-def-file`, `DEVHUB_SFDX_AUTH_URL`, and the strings `scratch` /
`DEVHUB` appear **nowhere** in `sf-validate.yml` at either ref. The only secret read by
either workflow is `SFDX_AUTH_URL`.

Root cause appears to be internal commit `c02bf111` "Remove Scratch Org Functionality" —
the feature was removed from the workflows, but `docs/consumer-setup.md` and
`CHANGELOG.md` were never updated.

**Why this is a configuration failure, not a code task.** There is no configuration
surface that expresses the intended design:

- Passing `org-mode: scratch` from a caller **fails the workflow call outright**
  ("unexpected input"), before any step runs.
- `.cairnci/config.json` cannot help. Org selection happens via the job's
  `environment:` binding, which is evaluated before any step — structural, not
  config-file-reachable.
- Setting `DEVHUB_SFDX_AUTH_URL` as a secret has no effect; nothing reads it.

The only way to obtain scratch-org validation today is to **re-implement the removed
feature inside CairnCI's reusable workflow** — i.e. exactly the code change the project
rule forbids. Logged instead of attempted.

**Consumer impact.** The consumer is provisioning a new Developer org specifically to
enable Dev Hub and use this path. That plan cannot be realised on `@v1`. Fallback is
check-only validation against a persistent org via `SFDX_AUTH_URL` — which works, but
is a different design with real tradeoffs: no clean-org guarantee, validation state
accumulates, and `RunLocalTests` runs against whatever drift exists in the shared org.

**Decision required from the maintainer** (not taken here):
1. Reinstate `org-mode` / `scratch-def-file` / `DEVHUB_SFDX_AUTH_URL` in
   `sf-validate.yml`, or
2. Remove the feature from `docs/consumer-setup.md` §5c, the §7 input table, and
   `CHANGELOG.md`, and state plainly that scratch-org validation is unsupported.

Either is fine. Shipping docs that promise an input the workflow rejects is not — it
cost a consumer a provisioning decision made on false information.

**Still open at v1.4.0; hit again by a second consumer (2026-12-10).** Wiring
`noraa-consulting/SkyTrack` to `CairnCI-Public@v1.4.0`, the maintainer asked for scratch
orgs as the org layers (SkyTrack's Dev Hub is a Developer Edition org, so it cannot create
sandboxes). Re-verified against the published tag:

- `sf-validate.yml@v1.4.0:3-85` declares the same 15 inputs listed above plus the single
  secret `SFDX_AUTH_URL`; `sf-deploy.yml@v1.4.0:3-94` likewise. Neither file contains
  `org-mode`, `scratch-def-file` or `DEVHUB` (the only "scratch" hits are a temp-dir
  variable at `sf-deploy.yml:564-570`).
- `docs/consumer-setup.md@v1.4.0:234-237` and `:343-344` still promise `org-mode: scratch`
  and `scratch-def-file`.

The deploy side has no scratch path either: `sf-deploy.yml` only authenticates with
`SFDX_AUTH_URL`, so a scratch org can be a deploy target only by hand-rotating that secret
before the org expires (30 days max). That is an operating burden, not a configuration
CairnCI offers. Consumer falls back to a persistent target org; no workaround attempted.

**Status (2026-12-10): decision: bring it back (validate only).** Implemented on branch `dogfood/pr-e-scratch-validate` (PR E, stacked on PR D, not yet opened). `sf-validate.yml` takes `org-mode` (`auth-url`|`scratch`) and `scratch-def-file` plus the optional declared secret `DEVHUB_SFDX_AUTH_URL`. Scratch mode checks the Dev Hub URL and definition file in pre-flight, creates a 1-day scratch org, and forces full-branch with no destructive changes or rule split. It deletes the org and logs out of the Dev Hub in guarded `always()` steps. It uploads no quick-deploy artifact, and `sf-deploy.yml` refuses `orgMode: scratch`. Docs §5c/§7 and the example are rewritten. Unit-tested without an org; **not yet run against a real Dev Hub.** Deploying to scratch orgs is out of scope.

---

## F2 — `examples/config.json` ships a key the resolver never reads (severity: medium)

**Config surface is silently wrong.** `examples/config.json:4` is `"delta": true`, but
the resolver reads `cfg["allowDeltaDeploys"]`:

```javascript
// sf-validate.yml — defaults object, and pick() looks up cfg[k] by these names
const defaults = { sourceDir, allowDeltaDeploys, allowDestructiveChanges, testLevel,
                   tests, wait, minCoverage, rollbackStrategy, ruleDeploy };
```

There is no aliasing from `delta` → `allowDeltaDeploys`. A consumer copying the shipped
example and writing `{"delta": false}` to get full-branch deploys **gets delta mode
anyway, with no warning**. Benign in the example only because the default is already
`true`.

This is a config-surface defect in the one artifact a consumer is told to copy. Fix the
example to `allowDeltaDeploys`, or add the alias, or warn on unrecognized keys.

**Status (2026-12-10): fixed on branch `dogfood/pr-b-config-docs` (PR B, not yet opened).** The resolver in both workflows accepts `delta` as an alias for `allowDeltaDeploys` (`allowDeltaDeploys` wins, with a warning, if both are set) and warns on unknown keys; `examples/config.json` uses `allowDeltaDeploys`. Unit-tested in `tests/unit/sf-config-resolver.test.mjs`.

---

## F3 — config-file key list in the docs is incomplete (severity: low)

`docs/consumer-setup.md:252-255` lists only `sourceDir`, `testLevel`, `tests`, `wait`,
`rollbackStrategy` as config-file keys. The resolver also honours `allowDeltaDeploys`,
`allowDestructiveChanges`, `minCoverage`, and `ruleDeploy`. A consumer reading the docs
would not know four of the nine knobs exist — pushing them toward caller inputs for
settings that belong in version-controlled config.

**Status (2026-12-10): fixed on branch `dogfood/pr-b-config-docs` (PR B, not yet opened).** `consumer-setup.md` §6 lists every config key with its input, default and the workflow that reads it; `tests/unit/sf-docs-defaults.test.mjs` fails CI if that table and the resolvers' `defaults` drift.

---

## F4 — stale defaults table misstates the toolchain (severity: low)

`docs/consumer-setup.md:269` states `node-version` defaults to `lts/*`. Actual defaults:
`"20"` at v1.0.0, `"22"` at v1.3.0. Likewise `sf-cli-version` is documented `latest`
(actual `2.142.7` at v1.3.0) and `sgd-version` `stable` (actual `6.31.0`). The
`lts/*` string matches no shipped workflow at any ref. This propagated into a consumer
repo: `SalesforceGameCenter/.github/workflows/caller-validate.yml:18` repeats all three
wrong values as guidance comments.

**Status (2026-12-10): fixed on branch `dogfood/pr-b-config-docs` (PR B, not yet opened).** §7 shows `22` / `2.142.7` / `6.31.0`; `bump-sf-toolchain.yml` now rewrites those docs rows with the workflow defaults, and a unit test checks they match. `examples/caller-validate.yml` no longer suggests Node 20 / old versions.

---

## F5 — docs name the wrong repository (severity: low)

`docs/consumer-setup.md:65,80,113,122` reference `Fossiltalk/CairnCI/...`; the repo is
`Fossiltalk/CairnCI-Public`. This already caused a real consumer-side break and fix
commit (`e3b3ccd` "Fix Validate Caller Reference" in SalesforceGameCenter).

**Status (2026-12-10): fixed on branch `dogfood/pr-b-config-docs` (PR B, not yet opened).** No `Fossiltalk/CairnCI[/@]` references remain in `docs/`, `examples/` or `README.md`; Path B vendors from `CairnCI-Public@v1.4.0`, including `extension-caller`, and rewrites the workflows to call the local copy.

---

## F6 — `actions/cache` can publish authenticated org state (severity: medium, security)

`sf-validate.yml` caches `~/.npm-global`, `~/.local/share/sf`, **and `~/.sf`** under key
`sf-toolchain-${{ runner.os }}-node…-cli…-sgd…`. The cache step runs before the
`sf org login sfdx-url` step, but `actions/cache` saves in a **post-job** step — so on a
cache miss the uploaded cache can contain `~/.sf` with live org auth, stored in the
repo's Actions cache and restorable by any later job in that repo.

No configuration input gates this; the cache step has no enable/disable surface. A
consumer who does not want org credentials in the Actions cache has no config-only
remedy. Also note the cache key uses `runner.os` (`Linux` for both x64 and arm64), so a
mixed-architecture self-hosted pool shares one entry.

**Status (2026-12-10): fixed on branch `dogfood/pr-a-security-hygiene` (PR A, not yet opened).** Both workflows cache only `~/.npm-global` and `~/.local/share/sf` (never `~/.sf`/`~/.sfdx`), the key includes `runner.arch`, and a final `if: always()` step logs out of the org so no auth outlives the job on persistent runners. Unreleased CHANGELOG "Security".

---

## F7 — no config surface to disable the toolchain cache on self-hosted runners

Related to F6. On a persistent self-hosted runner the cache is redundant (the toolchain
is already installed and the workflow's own version check skips reinstalling), but it
cannot be turned off through inputs or `.cairnci/config.json`. Minor cost, but it is
another case where a legitimate consumer design is inexpressible in configuration.

**Status (2026-12-10): fixed on branch `dogfood/pr-a-security-hygiene` (PR A, not yet opened).** New boolean input `cache-toolchain` (default `true`) on both workflows gates the cache step; documented in `consumer-setup.md` §7 and §8.

---

## F8 — quick-deploy reuse is unreachable on private repos (severity: medium)

**Intended design.** Deploy on merge by quick-deploying the validation that already ran on
the PR (documented: reuse the `sf-validation-*` artifact, needs `gh` + `unzip` on the runner).

**What happens.** The deploy job declares `permissions: { contents: write,
pull-requests: write }` (`sf-deploy.yml:118-120` @ v1.3.0). Declaring any permission sets
every unlisted scope to `none`, so `actions: read` is withheld. The lookup step lists
artifacts with `github.token` (`sf-deploy.yml:523-532`), which on a **private** repo needs
`actions: read`. Errors are swallowed (`2>/dev/null || true`), so no artifact is ever
found and every deploy silently becomes a full deploy with tests. Public repos are not
affected, which is presumably why this went unnoticed.

**No config remedy.** A caller cannot grant a callee job a scope that the callee's own
`permissions:` block omits. Only adding `actions: read` to `sf-deploy.yml` fixes it.

**Status (2026-12-10): partly addressed on branch `dogfood/pr-a-security-hygiene` (PR A, not yet opened).** The artifact listing no longer swallows errors: a 403 emits a `::notice::` naming the missing `actions: read`, and other failures are reported too (still falling back to a full deploy). Adding `actions: read` to the deploy job awaits the maintainer's decision (caller-visible permission change: minor with migration note, or next major).

**Status (2026-12-10): decision: ship in a minor release with a migration note.** Implemented on branch `dogfood/pr-f-actions-read` (PR F, stacked on PR E, not yet opened). The deploy job requests `actions: read`; `examples/caller-deploy.yml` and `consumer-setup.md` §5 show the job-level `permissions:` block; the Unreleased CHANGELOG "Changed" entry carries the migration note and the failure symptom. The 403 `::notice::` from PR A stays as the fallback. Not yet run on a private consumer repo.

---

## F9 — pinning the reusable workflows does not pin the composite action (severity: medium)

A consumer pinning `sf-validate.yml@v1.3.0` / `sf-deploy.yml@v1.3.0` still executes
`Fossiltalk/CairnCI-Public/.github/actions/extension-caller@v1` at the **floating** `v1`
(`sf-validate.yml:315,549,558`; `sf-deploy.yml:328,659,668` @ v1.3.0). The pre-deploy call
at `sf-deploy.yml:328` has no `if:`, so it runs on every deploy. Today `v1` and `v1.3.0`
both resolve to `52f197ab`; they diverge the moment `v1` moves. No input or config key
overrides the ref, so a reproducible pin is not expressible by configuration.

**Status (2026-12-10): fixed on branch `dogfood/pr-c-release-pin` (PR C, not yet opened).** Option (a), release-time rewrite: `publish-tag.yml` runs `.github/scripts/pin-self-references.mjs`, which rewrites every `Fossiltalk/CairnCI-Public/.github/actions/*@v1` in the published YAML under `.github/` to the exact tag and fails the release if any self-reference points elsewhere. Internal keeps `@v1` for development; `examples/` and `docs/` are untouched. Unit tests include a dry run over the real published files. Not yet exercised by a real tag.

---

## F10 — deploy delta is based on `github.event.before`, so failed or cancelled deploys drop changes (severity: high, correctness)

`sf-deploy.yml:273-284` @ v1.3.0 computes the delta as `github.event.before..HEAD`. The
base is the previous *push*, not the last *successful deploy*. So:

- A deploy that fails (e.g. coverage gate) leaves its changes undeployed; the next push's
  delta does not include them.
- A queued deploy cancelled by GitHub concurrency (only one pending run per group is kept,
  even with `cancel-in-progress: false`) is dropped entirely.

The org silently drifts from `main`. **Config workaround exists** — `delta: "false"` on
the deploy caller (full-branch deploys) — but it costs the delta feature, and nothing in the
docs warns that delta deploys are only safe if every push deploys successfully. Fix idea:
base the delta on the SHA of the last successful deploy (e.g. a tag or a stored marker).

**Status (2026-12-10): docs warning on branch `dogfood/pr-a-security-hygiene` (PR A, not yet opened).** `consumer-setup.md` §5d now warns that delta deploys are safe only if every push deploys successfully, with `delta: false` as the workaround. The last-successful-deploy base (design in the handoff) awaits the maintainer's decision.

**Status (2026-12-10): fixed on branch `dogfood/pr-g-deploy-delta-base` (PR G, not yet opened; stacked on PR F).** Maintainer chose to build it. `sf-deploy.yml` records each fully successful deploy in the tag `cairnci/deployed/<branch>` (compare-and-swap, forward only) and diffs the next deploy from it; no usable tag means one full deploy. `sf-validate.yml` uses the same base so quick deploys match. Opt out with `deltaBase: push`. The §5d warning is replaced by the new behavior. Tested at git level in temp repos only, not against a real org or GitHub tag ruleset.

---

## F11 — docs recommend `environment: ${{ github.ref_name }}` without the plan caveat (severity: low)

The consumer caller examples bind the deploy job to an environment named after the branch.
GitHub Environments are unavailable for **private** repos on GitHub Free (orgs and
personal accounts). Configuration handles it — omit `environment:` and use a repo-level
`SFDX_AUTH_URL`, which `sf-deploy.yml:18-22` supports with a default of `""` — but the docs
should say so, since the example is the first thing a Free-plan private consumer copies.

**Status (2026-12-10): fixed on branch `dogfood/pr-b-config-docs` (PR B, not yet opened).** `examples/caller-deploy.yml` now says, in the header and at `environment:`, that private repos on GitHub Free have no Environments: remove the line and use a repository secret.

---

## F12 — documented way to get the auth URL no longer works (severity: medium, onboarding)

`docs/consumer-setup.md:34` @ v1.3.0 says to run `sf org display --target-org myorg --verbose`
and copy the "Sfdx Auth Url". Current Salesforce CLI (seen on 2.155.8) **redacts** that field:
`sfdxAuthUrl` comes back as `[REDACTED] Use 'sf org auth show-sfdx-auth-url' to view`. A
consumer following the docs (or scripting it with `jq -r .result.sfdxAuthUrl`) stores the
placeholder or an empty value as `SFDX_AUTH_URL`. The first real validate run on the
dogfood repo (run `48000881272`) failed at pre-flight with "SFDX_AUTH_URL secret is empty
or not set."

Fix: document `sf org auth show-sfdx-auth-url --target-org <alias> --json | jq -r
.result.sfdxAuthUrl | gh secret set SFDX_AUTH_URL`. Consider also having pre-flight check
the `force://` prefix, so a placeholder value fails with a clear message instead of later
at login.

**Status (2026-12-10): fixed on branch `dogfood/pr-a-security-hygiene` (PR A, not yet opened).** §2 now uses `sf org auth show-sfdx-auth-url --json | jq -r .result.sfdxAuthUrl | gh secret set SFDX_AUTH_URL` (CLI 2.136.8+, which the pinned 2.142.7 meets; `--env` for Environments). Pre-flight in both workflows fails with a clear `::error::` when the secret does not start with `force://`, without echoing it (unit-tested with the `[REDACTED]` placeholder).

---

## F13 — CairnCI-Public is unusable from any other GitHub owner (BLOCKER, severity: critical)

**Intended design.** A consumer repo owned by a different account or org (here
`noraa-consulting/SalesforceGameCenter`) calls `Fossiltalk/CairnCI-Public/...@v1.3.0`.

**What happens.** Both reusable workflows deliberately declare **no** `secrets:` under
`workflow_call` and require callers to use `secrets: inherit` (`sf-validate.yml` comment
at ~line 81, `sf-deploy.yml` comment at ~lines 90-94 @ v1.3.0). But GitHub only honors
`secrets: inherit` when the caller and the reusable workflow are in the **same
organization or enterprise**. Across owners, inherit silently passes nothing. Validate
run `48000881272` (rerun after the secret was verified non-empty, updated 14:11:28Z)
logged `SFDX_AUTH_URL: ` (empty, not `***`) and failed pre-flight. This only surfaced
after Game Center moved from `Fossiltalk` to `noraa-consulting`; before that, caller and
callee shared an owner.

**No config remedy.** Passing the secret explicitly
(`secrets: { SFDX_AUTH_URL: ${{ secrets.SFDX_AUTH_URL }} }`) is rejected because the callee
does not declare it. The only consumer-side options are to move the consumer under
`Fossiltalk` or to copy the workflows into the consumer's owner (vendoring), both of which
defeat the point of a public reusable pipeline.

**Fix direction.** Declare `SFDX_AUTH_URL` as an optional `workflow_call` secret so
external callers can pass it explicitly, while keeping `inherit` working for
environment-scoped secrets in same-owner callers (the reason the declaration was left out,
per the `sf-deploy.yml` comment). This needs design work, not just a one-line change.

**Status (2026-12-08):** fixed on branch `fix-cross-owner-secrets`, PR
Fossiltalk/CairnCI-Internal#13 — optional declared secret plus explicit mapping in docs.
Verified cross-owner from Game Center (run 48079432707: auth succeeded). Awaiting
merge and a core release (proposed v1.3.1).

**Status (2026-12-10): shipped in v1.3.1** (PR Fossiltalk/CairnCI-Internal#13, merged): `SFDX_AUTH_URL` is an optional `workflow_call` secret in both workflows, and the docs and examples map it explicitly. Closed.
