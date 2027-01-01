# Changelog

All notable changes to CairnCI are documented here. This project adheres to
[Semantic Versioning](https://semver.org/). Consumers pin the reusable
workflows by major tag (e.g. `@v1`); see
[docs/consumer-setup.md](docs/consumer-setup.md).

## [Unreleased]

### Added

- **`scratch-permission-sets` input on `sf-validate.yml`**: permission sets to
  assign in the scratch org before the Apex tests run (`org-mode: scratch`
  only). When set, `source-dir` is deployed to the scratch org first, without
  tests, so the sets exist. Empty by default, which keeps the check-only
  behavior of v1.5.0. It never touches the `SFDX_AUTH_URL` org.

### Changed

- **Docs:** `docs/consumer-setup.md` §5c lists the scratch org limits per Dev Hub
  edition and says which checks scratch mode leaves to the deploy.

## [v1.5.0] - 2026-12-30

### Security

- **The toolchain cache could store org auth.** Both workflows cached `~/.sf`,
  and `actions/cache` saves after the org login, so live auth could land in the
  repository's Actions cache. Only `~/.npm-global` and `~/.local/share/sf` are
  cached now, and the cache key includes `runner.arch`.
- **Org auth outlived the job on self-hosted runners.** Both workflows now log
  out of the target org in a final `if: always()` step.

### Added

- **`noTestsRun` config key / `no-tests-run` input on `sf-validate.yml`**
  (`warn` or `fail`, default `warn`): what the coverage gate does when the
  validation should have run Apex tests but ran none. Ignored when the test
  level is `NoTestRun`, and with `RunSpecifiedTests` or `RunRelevantTests`
  when the change holds no Apex classes or triggers.
- **`RunRelevantTests` (Beta) test level** is now documented and handled by the
  coverage gate. Salesforce picks the tests from what the change deploys.
- **`org-mode: scratch` on `sf-validate.yml`** (inputs `org-mode`,
  `scratch-def-file`; optional secret `DEVHUB_SFDX_AUTH_URL`). Validates
  against a 1-day scratch org created from your Dev Hub, deleted when the job
  ends. Always full-branch (no delta, destructive changes or rule split), never
  reused for a quick deploy (`sf-deploy.yml` refuses `orgMode: scratch`), and
  validate-only. The feature has been documented since v1.0.0, but its code
  was removed in June 2026 without the docs being updated, so every published
  release rejected `org-mode` as an unexpected input.
- `cache-toolchain` input (boolean, default `true`) on both workflows, to turn
  the toolchain cache off on persistent self-hosted runners.

### Changed

- **Quick deploy now works on private repositories.** The deploy job requests
  `actions: read`, which listing the PR's validation artifacts needs there.
  This resolves the v1.4.0 known limitation (every private-repo deploy fell
  back to a full deploy with tests).

  **Migration:** a deploy caller job with an explicit `permissions:` block
  must add `actions: read` (next to `contents: write` and
  `pull-requests: write`). Otherwise GitHub fails the run before any step
  starts, with an error like *"The nested job 'deploy' is requesting
  'actions: read', but is only allowed 'actions: none'"*. Callers without a
  block are unaffected when the repository's default workflow permissions are
  the permissive (read and write) setting; with the restricted default the
  deploy call already needed an explicit block for `contents: write`, so add
  `actions: read` there. `examples/caller-deploy.yml` and
  `docs/consumer-setup.md` §5 show the block.
- **Delta deploys start at the last successful deploy, not the previous
  push.** A deploy used to diff from `github.event.before`, so the changes of a
  failed or cancelled deploy were left out of every later delta and the org
  drifted from the branch. `sf-deploy.yml` now records each fully successful
  deploy in the lightweight tag `cairnci/deployed/<branch>` (branch name with
  `%` and `/` escaped), moved forward only, and the next deploy diffs from it.
  PR validation diffs from the base branch's tag too, so quick deploys still
  match. New input `delta-base` / config key `deltaBase` (`last-deploy`,
  the default, or `push` for the old behavior). See `docs/consumer-setup.md`
  §5d.

  **Upgrade note:** the first deploy of each branch after upgrading finds no
  tag and deploys the whole `source-dir` once (seed the tag to avoid it). The
  tag push uses the deploy's existing `contents: write`; a tag ruleset covering
  `cairnci/deployed/*` blocks it, which only warns, and the next deploy is full
  again.
- **Config file: `delta` is accepted as an alias for `allowDeltaDeploys`.**
  `examples/config.json` shipped `"delta"`, which the resolver never read, so
  `{"delta": false}` silently kept delta mode. If both keys are set,
  `allowDeltaDeploys` wins, with a warning.
- **Config file: unknown keys warn.** Any key other than the documented ones
  (and `$comment`) is reported with a `::warning::` instead of being ignored
  silently; a key of the other workflow is noted, not warned about. A config
  file that is not a JSON object is ignored with a warning.
- The toolchain bump workflow now also updates the defaults table in
  `docs/consumer-setup.md`, and a unit test fails CI if the two drift.

- **Toolchain install does less work.** An exact `sf-cli-version` /
  `sgd-version` skips the npm registry lookup, and the cache key records
  whether sfdx-git-delta is installed (`sgdnone` otherwise), so a cache saved by
  a full-branch run is not restored into a delta run that then reinstalls the
  plugin on every job. The deploy job reads the repository id from
  `github.repository_id` instead of an API call.
- **Extension failures say why.** The extension caller's error and warning
  annotations now include the failure reason (entry not found, clone failure
  and so on) it already recorded.

- **Config file: `null` counts as unset**, like an empty string, instead of
  resolving to the text `null` (which, for example, turned delta mode off).

### Fixed

- **A validation that ran no tests reported 100% coverage and passed**
  (CairnCI-Public #7). It now reports coverage as `none` (log: `n/a`), and the
  coverage gate warns, or fails with `noTestsRun: fail`, and says so in the run
  summary. How the gate treats a change depends on the test level:
  `RunLocalTests` and `RunAllTestsInOrg` always check coverage, since the org's
  tests run whatever the change holds; `RunSpecifiedTests` and
  `RunRelevantTests` skip the gate quietly when the change has no Apex classes
  or triggers (a custom field, say); `NoTestRun` never checks.
- **A validate run with nothing to validate looked like a pass**
  (CairnCI-Public #4). It now adds a notice on the run page and a line in the
  run summary.
- **The setup guide linked to callers that aren't published**
  (CairnCI-Public #2). Path B now points at `examples/caller-validate.yml` and
  `examples/caller-deploy.yml`.
- **A placeholder `SFDX_AUTH_URL` failed late, at login.** Pre-flight now fails
  with a clear message when the secret does not start with `force://`, such as
  the `[REDACTED]` text current CLIs print from `sf org display --verbose`. The
  docs now get the URL with `sf org auth show-sfdx-auth-url` (CLI 2.136.8+).
- **Quick deploy hid why it could not list artifacts.** A failed artifact
  listing now emits a `::notice::`; on HTTP 403 it names the missing
  `actions: read` permission (the private-repo limitation below).
- **Docs: config keys, defaults and repository names.** §6 lists every config
  key with its input, default and the workflow that reads it; the §7 defaults
  for `node-version`, `sf-cli-version` and `sgd-version` match the workflows
  (`22`, `2.142.7`, `6.31.0`); every reference points at
  `Fossiltalk/CairnCI-Public`, and Path B vendors from it, including the
  extension caller. `examples/config.json` uses `allowDeltaDeploys` and lists
  every key; `examples/caller-deploy.yml` explains what to do on GitHub Free,
  and `examples/caller-validate.yml` no longer suggests a Node 20 toolchain.
- **Pinning a release did not pin its extension caller.** The reusable
  workflows called `extension-caller@v1`, so `sf-*.yml@vX.Y.Z` ran whatever
  `v1` pointed at. `publish-tag.yml` now rewrites every
  `Fossiltalk/CairnCI-Public/.github/actions/*@v1` reference in the published
  workflow and action files to the exact release tag, and refuses the release
  if any self-reference is left unpinned. The floating `v1` copy then calls the
  same exact tag. `examples/` and `docs/` keep `@v1`: there the consumer picks
  the pin.

## [v1.4.0] - 2026-12-08

### Security

- **Quick deploy could deploy files planted by a fork PR.** `sf-deploy.yml`
  unzipped every `sf-validation-*` artifact in the repository — including ones
  uploaded by fork PR runs — into the checkout before checking it. Artifacts
  are now read in a scratch directory (only `validation.json`), and only
  artifacts from runs of the repository's own branches are considered.
- **Quick deploy could replay a validation of different content.** Any
  validation whose PR head was an ancestor of HEAD was reused, so a stale base
  or another PR's validation could be deployed. `validation.json` (now
  `version: 2`) records the validated source tree, base tree and mode, and a
  validation is reused only on an exact match; anything else is a full
  deploy. Older artifacts are ignored.
- **OmniStudio extension: the org session token could reach logs.** Browser
  errors embed the `frontdoor.jsp?sid=` URL; the token is now masked
  (`::add-mask::`) as soon as it is read and redacted from error details.
- **Gate bypasses.** `field-governance-gate` and `permset-access-gate` counted
  XML comments as metadata, and the field gate accepted a lookup-filter or
  picklist-value `<description>` as the field's own. Both now read only real,
  top-level elements and decode CDATA/entities. Annotation text from PR XML is
  escaped, so it can no longer forge annotations or `::stop-commands::`.

### Fixed

- **PR validation diffed against the wrong base** when the base branch had
  moved (or on a late re-run): the delta now starts at the merge commit's
  first parent, not `origin/<base>`.
- **Delete-only changes went green and were never deployed.** Validation and
  deploy now treat deletions as changes when `allowDestructiveChanges` is on,
  and the rule/OmniStudio split paths keep their destructive changes.
- **Rule deployments failed on production orgs**: rule (de)activation no longer
  forces `--test-level NoTestRun`, which production rejects.
- **A failed split deploy left the org partly changed without saying so.** The
  job now lists the rules left inactive and the OmniStudio metadata left live.
- **The coverage gate failed open**: an unreadable result or a non-integer
  `minCoverage` passed. Both now fail the gate.
- **Releases**: `publish-tag.yml` refuses prerelease tags, tags not on `main`
  and versions older than the newest published release, before pushing
  anything; `main`, the exact tag and the major alias are pushed atomically.
- **The SF CLI compatibility table blamed the CLI for a broken org login.** The
  probe now runs a pinned-CLI control; if that fails, nothing is recorded or
  published and a tracking issue is opened. Failing scheduled integration runs
  also open a tracking issue.

### Known limitations

- On **private** repositories quick deploy is still unavailable: the deploy
  job does not request `actions: read`, which listing artifacts needs, so it
  always runs a full deploy. Adding it would break callers that set explicit
  `permissions:`; it will ship with a documented caller change.

## [v1.3.1] - 2026-12-08

### Added

- **field-governance-gate extension** — an org-free PR gate
  (`.github/actions/field-governance-gate/`) that verifies newly created **and
  modified** Salesforce fields carry the governance metadata the repo requires:
  Description, Help Text, Data Owner, Field Usage, Data Sensitivity Level and
  Compliance Categorization. No org connection and no `sf` CLI — pure git plus
  filesystem. Policy is source-tracked in the consumer repo (default
  `.cairnci/field-governance-gate.json`; see
  `examples/field-governance-gate.json`) and layered: repository-level
  `severity`/`require`, then per-object-family `objectTypes`, then the first
  matching scoped rule, then per-object `objectOverrides`, then per-tag.
  Requirements support `severity`, `minLength`, `allowed` and `pattern`
  constraints, not just presence. Bypass patterns for objects and fields work
  globally and per rule (they union). Follows the extension exit-code contract
  (0 ok, 10 warn, 1 error, 2 config), and annotations are anchored to the field
  file so they land on the PR diff. Released as `field-governance-gate/v1.0.0`.

- **Per-tag severity in `field-governance-gate`** (`field-governance-gate/v1.1.0`)
  — `severity` inside a `require` entry sets the severity for that one tag,
  overriding every layer including `objectOverrides`. It is the only way to
  express "a missing description blocks the PR but a missing tooltip only
  warns": scoped rules match per *field*, not per tag, so every tag in one rule
  otherwise shares its severity. Tags that omit it inherit the resolved layer
  severity, so only the exceptions need naming. Supports the usual adoption
  path — enable a requirement as `warn` everywhere, then promote tags to
  `error` one at a time.

  Because it only audits fields the PR touched, adopting a standard does not
  require backfilling existing metadata first.

### Changed

- **`field-permset-gate` is renamed to `field-governance-gate`** and rewritten
  onto the current extension pattern (`run.sh` + `gate.mjs` + pure `lib/`,
  JSON config, exit-code contract, sticky PR comment). Its permission-set
  *access* checks are not carried over — those belong to `permset-access-gate`,
  which shipped in v1.3.0. `forbid-breaking-field-changes` is dropped as
  out of scope for a governance gate. See the migration table in
  `.github/actions/field-governance-gate/README.md`. Docs and examples that
  used `field-permset-gate` as the running example now reference the new name.

### Fixed

- **Consumers owned by another account or organization never received
  `SFDX_AUTH_URL`.** `sf-validate.yml` and `sf-deploy.yml` declared no secrets
  and required `secrets: inherit`, but GitHub only honors `inherit` for reusable
  workflows in the same organization or enterprise, so every external consumer
  failed pre-flight with "SFDX_AUTH_URL secret is empty or not set". Both
  workflows now declare `SFDX_AUTH_URL` as an optional `workflow_call` secret,
  so callers can map it explicitly (`secrets: { SFDX_AUTH_URL: ... }`); the
  docs and example callers now do so. `secrets: inherit` keeps working for
  same-owner callers, and an `SFDX_AUTH_URL` secret on the GitHub Environment
  named by `environment` still takes precedence inside the job. The pre-flight
  error now explains the cross-owner case.

- **`field-governance-gate` silently ignored unknown `require` constraints.** A
  typo'd or unsupported key inside a constraints object was dropped, so a
  policy that looked configured did nothing — a `severty` typo would leave a
  requirement blocking merges with no indication why. Unknown keys are now a
  config error (exit 2) naming the valid set. Shipped in
  `field-governance-gate/v1.1.0`; stricter than v1.0.0, but v1.0.0 was
  published the same day and no consumer config predates it.
- **Data Owner was checked against an element Salesforce rejects.**
  `field-permset-gate` looked for `<businessOwner>`; a check-only deploy against
  a live org fails that outright (`Element ...businessOwner invalid at this
  location in type CustomField`). The real elements are `<businessOwnerUser>`
  and `<businessOwnerGroup>`, either of which now satisfies the requirement.

## [v1.3.0] - 2026-07-21

### Added

- **`omnistudioStandardRuntimeFirst` deploy setting** — opt-in 2-step deploy
  path on `sf-deploy.yml` (config key `omnistudioStandardRuntimeFirst`, input
  `omnistudio-standard-runtime-first`): changed OmniStudio Standard Runtime
  content (`OmniScript`, `OmniIntegrationProcedure`, `OmniDataTransform`,
  `OmniUiCard`) deploys in its own step before the rest of the changed
  metadata, mirroring the `ruleDeploy` split pattern. Adjacent OmniStudio
  config/tracking types stay in the main deploy. Delta mode only; quick deploy
  is bypassed when OmniStudio changes are present. Does not apply to
  managed-package (`vlocity_cmt`) OmniStudio. See
  [docs/consumer-setup.md](docs/consumer-setup.md) §5e.
- **permset-access-gate extension** — an org-free PR gate
  (`.github/actions/permset-access-gate/`) that inspects the current PR's git
  diff for newly created Salesforce custom fields and objects and verifies that
  the permission sets committed in the repo grant a configured minimum access
  level to each. No org connection and no `sf` CLI: pure git plus filesystem,
  so it adds no round trips to the pipeline. Config is source-tracked in the
  consumer repo (default `.cairnci/permset-access-gate.json`; see
  `examples/permset-access-gate.json`) with per-permission-set rules, a
  severity of `error` (blocking) or `warn` (non-blocking), and bypass patterns
  that apply globally or to a single rule. Findings surface as GitHub
  annotations, a job-summary table, and a sticky PR comment listing every
  missing permission, with an exit code following the extension contract
  (`0` ok, `10` warn, `1` error, `2` config/environment). Runs standalone or
  through the extension caller. See
  [docs/extensions.md](docs/extensions.md).

  The Salesforce-specific rules it encodes were verified with check-only
  deploys against a live org: required and master-detail fields cannot carry
  field permissions at all (exempt); formula, auto-number and roll-up summary
  fields accept `editable` but can never honor it, so an `edit` requirement
  downgrades to `read` rather than failing the PR; and a master-detail child
  object accepts View All / Modify All but additionally requires `read` on its
  master in the same permission set, which the gate reports as a
  `master-dependency` finding.

  Because Salesforce accepts `editable=true` on a formula, auto-number or
  roll-up field while the org stores `editable=false`, the gate also reports
  that as a `field-drift` finding at the rule's severity — on by default, since
  the grant reads as meaningful in review but has no effect in the org. Turn it
  off with `flagEditableOnReadOnlyFields: false`, globally or on a single rule.

- **omnistudio-standard-runtime-cache-refresh extension** — a post-deploy
  drift check and forced reactivation for OmniStudio **Standard Runtime**
  components (`.github/actions/omnistudio-standard-runtime-cache-refresh/`).
  Not applicable to the `vlocity_cmt` managed-package runtime. Reads the
  deploy's own delta manifest (Metadata API types `OmniScript`,
  `OmniIntegrationProcedure`, `OmniUiCard`, `OmniDataTransform`), SOQL-checks
  active state on the SObject layer (`OmniProcess` / `OmniUiCard` /
  `OmniDataTransform`, where manifest fullName = `UniqueName`), and only for
  out-of-sync components drives the org's own compile/activation Visualforce
  pages (`omnistudio__OmniLwcCompile`, `omnistudio__FlexCardCompilePage`)
  with a headless browser, reusing the deploy job's existing `sf` session via
  `frontdoor.jsp` — no credential inputs. Success requires a SOQL re-check;
  anything unconfirmed becomes an `OmniStudio (Standard Runtime):` `::warning`
  plus a job-summary row and the job still succeeds — **warn-only by design**
  (a deliberate deviation from `field-permset-gate`'s fail-on-violation; no
  rollback, drift is re-detected on every subsequent run). Config via inputs
  and/or `.cairnci/omnistudio-standard-runtime-policy.json`
  (`examples/omnistudio-standard-runtime-policy.json`) with **input > file >
  default** precedence, matching core's `.cairnci/config.json` convention.
  Unlike its dependency-free siblings it bundles `puppeteer-core` via
  `@vercel/ncc` into a checked-in `dist/` (no run-time install; uses the
  runner's preinstalled Chrome). See
  [docs/omnistudio-standard-runtime.md](docs/omnistudio-standard-runtime.md).

## [v1.2.0] - 2026-07-20

### Added

- **Extension caller framework** — an optional, source-tracked way to hook
  consumer-developed extensions into the pipeline. Consumers commit
  `.cairnci/extensions.json` (see `examples/extensions.json`) listing
  extensions in run order, pinned to lifecycle phases (`pre-validate`,
  `post-validate-success`, `post-validate-failure`, `pre-deploy`,
  `post-deploy-success`, `post-deploy-failure`), each configurably blocking or
  non-blocking. Extensions are local scripts in the consumer repo or entries
  in any external git repo pinned to a ref (cloned outside the workspace).
  Exit-code contract: `0` = ok, `10` = warn (never blocks), anything else =
  error (blocks only when `blocking: true`). New `extensions-config-file`
  input on `sf-validate.yml` and `sf-deploy.yml`. The caller
  (`.github/actions/extension-caller/`) is core framework: it publishes to
  CairnCI-Public together with the reusable workflows on every core `v*` tag
  and the workflows reference it at
  `Fossiltalk/CairnCI-Public/.github/actions/extension-caller@v1`, so both
  always come from the same release (`publish-extension.yml` refuses
  `extension-caller/v*` tags). Extension development happens on the
  `CairnCI-External` branch; extensions still release to CairnCI-Extensions
  via the scoped-tag pipeline. See [docs/extensions.md](docs/extensions.md).

## [v1.1.0] - 2026-07-14

Toolchain reproducibility and Node.js compatibility. The reusable workflows now
default to a pinned, validated toolchain instead of floating dist-tags. Consumers
pinning `@v1` pick this up automatically; the workflow inputs are unchanged, so
you can still override any version.

### Changed

- **Default Node.js version is now `22`** (was `20`). `@salesforce/cli` 2.142+
  bundles an `undici` that calls `worker_threads.markAsUncloneable` (Node
  >= 22.10) at CLI load, so Node 20 now crashes with
  `TypeError: markAsUncloneable is not a function`. Override with `node-version`
  if needed (sfdx-git-delta still requires >= 20).
- **Default `@salesforce/cli` is now pinned to `2.142.7`** (was the floating
  `latest` dist-tag), for a reproducible toolchain.
- **Default `sfdx-git-delta` is now pinned to `6.31.0`** (was the floating
  `stable` dist-tag).

### Added

- **[SF CLI compatibility table](docs/compatibility.md)** — the
  `@salesforce/cli` versions CairnCI has validated end-to-end against a real org
  (with Node version and date), so you know which version is safe to pin. Kept
  current automatically.

## [v1.0.0] - 2026-07-03

First stable public release. The `sf-validate` and `sf-deploy` reusable
workflows are published to
[Fossiltalk/CairnCI-Public](https://github.com/Fossiltalk/CairnCI-Public) and
pinnable at `@v1`.

### Added

- **`sf-validate`** reusable workflow — check-only `sf project deploy validate`
  on pull requests, `RunLocalTests` by default, with a configurable
  minimum-coverage gate (`min-coverage`).
- **`sf-deploy`** reusable workflow — branch→environment deploys on merge,
  reusing the PR's validation for a quick deploy with automatic full-deploy
  fallback.
- **Delta and full-branch modes** (`delta`) via
  [sfdx-git-delta](https://github.com/scolladon/sfdx-git-delta); full-branch
  mode skips the plugin entirely.
- **Destructive-change validation** (`allow-destructive-changes`) — validates
  metadata deletions detected between refs.
- **Matching/duplicate rule deploys** (`rule-deploy`) — 3-step
  deactivate→update→activate path, with active-rule-limit preflight checks.
- **`org-mode: scratch`** on `sf-validate` — validate against an ephemeral
  scratch org created from a Dev Hub (`DEVHUB_SFDX_AUTH_URL`) and deleted
  afterward.
- **Rollback strategies** (`rollback-strategy`) — `none`, `revert-pr`, or
  `revert-push` to re-align git with the org after a failed deploy.
- **Configuration** via workflow inputs and/or an in-repo
  `.cairnci/config.json`, freely mixed (explicit input → config file →
  built-in default).
- **Pinnable toolchain** — Node, `@salesforce/cli`, and sfdx-git-delta versions
  are all overridable; runs on GitHub-hosted or self-hosted runners.
- Two adoption paths — reference a pinned `@v1` (recommended) or vendor the
  workflows in-repo (air-gapped / strict-security orgs).

### Notes

- The optional field-permission-set governance gate lives in
  [CairnCI-Extensions](https://github.com/Fossiltalk/CairnCI-Extensions),
  versioned independently and referenced as
  `Fossiltalk/CairnCI-Extensions/.github/actions/field-permset-gate@v1`.

## [v0.1.0-alpha.1] - 2026-06-03

### Added

- Initial pre-release: `sf-validate`, `sf-deploy` reusable workflows
- `field-permset-gate` composite action (later moved to CairnCI-Extensions)
- Delta and full-branch deploy modes
- `rollback-strategy`: `revert-pr` and `revert-push`
