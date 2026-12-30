# Handoff: fix the dogfood failures (F1–F13) against v1.4.0

**For:** a coding agent working in `Fossiltalk/CairnCI-Internal`.
**Source of findings:** [`internal/dogfood/dogfood-failures.md`](dogfood-failures.md). Read it first.
**Baseline:** the consumers (`noraa-consulting/SalesforceGameCenter`,
`noraa-consulting/SkyTrack`) pin `Fossiltalk/CairnCI-Public@v1.4.0`, using self-hosted
runners and private repos on GitHub Free, with cross-owner callers. Every line reference
below was checked against tag `v1.4.0` on 2026-12-10. `origin/main` has no commits past
`v1.4.0`, so the references hold for a branch cut from `main`.

---

## Ground rules

1. **Work in CairnCI-Internal only.** CairnCI-Public is written only by `publish-tag.yml`.
   Do not push to Public, and do not touch the consumer repos.
2. **Branch from `origin/main`, not the current local checkout.** The local branch
   `retrieve-org-metadata-tool` holds unrelated, uncommitted work. Use a worktree, or
   leave that branch alone.
3. **You are the maintainer fixing the product.** The "config over code" rule binds
   *consumers*: they may not patch CairnCI. Your job is to make each design expressible
   through configuration, so code changes are expected here.
4. **No release.** Releasing means stamping `## [Unreleased]` → `## [vX.Y.Z] - date` in
   `CHANGELOG.md`, merging, then tagging. The maintainer does that. Add your entries
   under `## [Unreleased]` only.
5. **Every behavior change needs a CHANGELOG entry and matching docs.** F1 exists
   because the docs and the code drifted apart. Don't create new drift.
6. **CI must pass.** CI runs `actionlint` (which shellchecks `run:` blocks), `yamllint -c
   .yamllint.yml .github/` and `node --test tests/unit/*.test.mjs`. Inline `node -e`
   resolvers are easier to test if you move them into `tests/lib`-style modules where
   that's practical. Follow the existing patterns in `tests/unit/`.
7. **Ask before making the decisions marked ⚠ DECISION.** They change the public
   contract. Implement the rest first.

---

## Status at v1.4.0

| ID  | Summary | Status at v1.4.0 | Severity | Type |
|-----|---------|------------------|----------|------|
| F1  | `org-mode: scratch` documented, not implemented | **Open** | high | ⚠ DECISION + code/docs |
| F2  | `examples/config.json` uses `delta`; resolver reads `allowDeltaDeploys` | **Open** | medium | code + example |
| F3  | Docs list only part of the config-file keys | **Open** | low | docs |
| F4  | Defaults table is wrong (`lts/*`, `latest`, `stable`) | **Open** | low | docs |
| F5  | Docs say `Fossiltalk/CairnCI/...` | **Partly fixed** | low | docs |
| F6  | Toolchain cache saves `~/.sf` (org auth) | **Open** | medium, security | code |
| F7  | Toolchain cache can't be turned off | **Open** | low | code (input) |
| F8  | Quick deploy unreachable on private repos | **Open** (now a known limitation in CHANGELOG) | medium | ⚠ DECISION + code |
| F9  | Pinned workflows call `extension-caller@v1` (floating) | **Open** | medium | code |
| F10 | Deploy delta base is `github.event.before` | **Open** | high, correctness | ⚠ DECISION + code |
| F11 | `environment: ${{ github.ref_name }}` with no Free-plan caveat in example | **Partly fixed** | low | example |
| F12 | Docs use `sf org display --verbose` (now redacted) | **Open** | medium | docs + pre-flight check |
| F13 | Secrets don't cross owners | **Fixed in v1.3.1** (PR #13) | — | none; update the log |

---

## Work items

### F13: close out (no code)
v1.3.1 declares `SFDX_AUTH_URL` as an optional `workflow_call` secret
(`sf-validate.yml:91-93`, `sf-deploy.yml:104-106`), and the docs show explicit mapping
(`consumer-setup.md:80-97`). Update the F13 **Status** in `dogfood-failures.md` to say it
shipped in v1.3.1.

### F6 + F7: toolchain cache (do first: security)
- **Where:** the `Cache Salesforce toolchain` steps, `sf-validate.yml:192-199` and
  `sf-deploy.yml:~207-214`.
- **Fix:**
  - Remove `~/.sf` from `path:`. It holds `sf org login` state, and `actions/cache` saves
    in a post-job step, after login. Check whether anything needs `~/.sf` from the cache
    (for example the `unsignedPluginAllowList.json` written under `~/.config/sf`, or
    plugin state). If something does, cache only that subpath. Never cache auth files.
  - Add `runner.arch` to the cache key, e.g.
    `sf-toolchain-${{ runner.os }}-${{ runner.arch }}-node…`.
  - Add a boolean input `cache-toolchain` (default `true`) to both workflows and put
    `if: inputs.cache-toolchain` on the cache step. Document it in §7 and mention it for
    self-hosted runners.
- **Also check** whether a logout or cleanup step should remove `~/.sf` auth at job end on
  persistent self-hosted runners. If you add one, make it `if: always()`.
- **Acceptance:** neither workflow caches anything under `~/.sf` that holds auth; the
  cache can be turned off with an input; the key includes the architecture; actionlint
  passes.

### F2 + F3: config-file key surface
- **Where:** the resolver `defaults`/`pick()` blocks at `sf-validate.yml:~150-180` and
  `sf-deploy.yml:~165-195`; `examples/config.json`; `consumer-setup.md` §6 (`:316-322`)
  and §5d (`:245`, which says "`delta: false` (input or config)" and so reinforces the
  wrong key).
- **Fix (do all three):**
  1. Accept `delta` as an alias for `allowDeltaDeploys` in the config file. If both are
     set, `allowDeltaDeploys` wins, with a `::warning::`.
  2. Warn (`::warning::`, not an error) on any unrecognized top-level key in
     `.cairnci/config.json`, ignoring `$comment`. Keep the known-key list in one place
     per workflow, the `defaults` object, plus any aliases.
  3. Change `examples/config.json` to use `allowDeltaDeploys`. List **every** key the
     resolver honors in §6: validate has `sourceDir, allowDeltaDeploys,
     allowDestructiveChanges, testLevel, tests, wait, minCoverage, rollbackStrategy,
     ruleDeploy`; deploy adds `omnistudioStandardRuntimeFirst` and has no `minCoverage`.
     Say which keys apply to which workflow.
- **Acceptance:** `{"delta": false}` in config gives full-branch mode; an unknown key
  warns; the docs list matches the `defaults` objects. Add a unit test if the resolver
  can be pulled out into a module.

### F4: defaults table
- **Where:** `consumer-setup.md:336-338` (and anywhere else that repeats them). Actual
  v1.4.0 defaults: `node-version` `"22"`, `sf-cli-version` `"2.142.7"`, `sgd-version`:
  read it from `sf-validate.yml:34-38`.
- **Fix:** correct the table. `bump-sf-toolchain.yml` moves these pins, so either have
  that workflow update the docs table too, or reword the table to "pinned; see the
  `default:` in `sf-validate.yml`" so it can't go stale. Prefer the first option if the
  bump workflow already edits files.
- **Acceptance:** the table matches the workflow defaults, and won't drift on the next
  bump.

### F5: repo name in docs
- **Where:** `consumer-setup.md:65` and `:132` still say `Fossiltalk/CairnCI/...`. `:80` is
  already correct.
- **Path B** (`:105-125`) tells consumers to vendor from "a checkout of `CairnCI`" and
  writes `vendored from Fossiltalk/CairnCI@v1.2.0`. Point it at `CairnCI-Public` and a
  current tag.
- **Acceptance:** `grep -n 'Fossiltalk/CairnCI[/@]' docs examples README.md` finds no
  wrong references (`CairnCI-Public`, `-Internal` and `-Extensions` are fine).

### F11: deploy caller example
- **Where:** `examples/caller-deploy.yml:5,28`. The docs caveat already exists at
  `consumer-setup.md:96-97`, but the example (the file people copy) doesn't have it.
- **Fix:** add a comment at `environment:` saying private repos on GitHub Free have no
  Environments, so remove the line and use a repository secret. Match the wording at
  `consumer-setup.md:96-97`.

### F12: getting the auth URL + pre-flight check
- **Where:** `consumer-setup.md:31-35`; the pre-flight step in both workflows
  (`sf-validate.yml:~115-125`, `sf-deploy.yml:~130-140`).
- **Fix:**
  - Docs: replace `sf org display --verbose` with
    `sf org auth show-sfdx-auth-url --target-org myorg --json | jq -r .result.sfdxAuthUrl | gh secret set SFDX_AUTH_URL`
    (plus the `--env <name>` variant for Environments). Check the command name against
    the CLI version pinned in the workflows and note the minimum version it needs.
  - Pre-flight: after the empty check, fail with a clear `::error::` if the value
    doesn't start with `force://`, and say how to get a real auth URL. Never echo the
    value.
- **Acceptance:** a placeholder value such as `[REDACTED] …` fails pre-flight with the
  new message, not at login.

### F9: pin the composite action with the workflow
- **Where:** `uses: Fossiltalk/CairnCI-Public/.github/actions/extension-caller@v1` at
  `sf-validate.yml:337,596,605` and `sf-deploy.yml:337,733,742`.
- **Constraint:** a `uses:` ref must be a literal; expressions aren't allowed, so an
  input can't choose it.
- **Fix options** (pick one, explain why in the PR):
  - (a) **Release-time rewrite:** `publish-tag.yml` rewrites `@v1` to the exact tag
    (`@vX.Y.Z`) in the files it publishes, so `sf-*.yml@v1.4.0` calls
    `extension-caller@v1.4.0` and the floating `v1` copy calls the matching exact tag.
    Internal keeps a placeholder or `@v1` for development. This option keeps one source.
  - (b) Check out CairnCI-Public at `github.workflow_sha`/`job_workflow_sha` and call the
    action by local path. This is more work and depends on runtime context; avoid it
    unless (a) can't work.
- **Acceptance:** in a published tag, every `extension-caller` reference points at that
  same exact tag. Add a check to `publish-tag.yml` that fails the release if any floating
  `@v1` self-reference remains.

### F1: scratch-org mode ⚠ DECISION
Both consumers want this. SkyTrack's Dev Hub is a Developer Edition org with no
sandboxes, so scratch orgs are its only disposable layer. Docs promise it at
`consumer-setup.md:232-239` and `:343-344`, the v1.0.0 CHANGELOG lists it, and the code
was removed in `c02bf111` "Remove Scratch Org Functionality".

**Ask the maintainer:** (1) reinstate it, or (2) remove it from the docs and CHANGELOG
and state it is unsupported.

- **Before asking,** read `git show c02bf111` and summarize *why* it was removed. Bring
  that reason with the question.
- **If reinstating (validate only):** add inputs `org-mode` (`auth-url`|`scratch`,
  default `auth-url`) and `scratch-def-file` (default `config/project-scratch-def.json`),
  and the optional secret `DEVHUB_SFDX_AUTH_URL`. In scratch mode: authorize the Dev Hub,
  run `sf org create scratch` with a short `--duration-days`, force full-branch mode (a
  new org is empty; warn if delta was requested), validate, then delete the scratch org
  in an `if: always()` step. Skip the `SFDX_AUTH_URL` pre-flight in scratch mode and
  check `DEVHUB_SFDX_AUTH_URL` instead. Check how quick-deploy artifacts (`validation.json`)
  behave. A scratch validation can never be quick-deployed to a different org, so either
  skip the artifact or mark it `mode: scratch` so `sf-deploy.yml` ignores it. Add an
  integration test path if `integration-permutations.yml` can reach a Dev Hub.
- **Deploying to a scratch org is out of scope.** Note in the docs that scratch orgs are
  validate-only.
- **If removing:** delete §5c and the two §7 rows, and add an Unreleased CHANGELOG
  "Removed" entry (and an errata note against v1.0.0) saying the feature isn't shipped.
- **Either way:** update F1 in `dogfood-failures.md`.

### F8: quick deploy on private repos ⚠ DECISION
v1.4.0 records this as a known limitation (CHANGELOG v1.4.0 "Known limitations";
`consumer-setup.md:176`). The fix is adding `actions: read` to the deploy job's
`permissions:` block (`sf-deploy.yml:121-123`). The problem: a caller job with explicit
`permissions:` that omits `actions: read` makes the call fail, because a callee can't
raise permissions above what the caller grants.

- **Ask the maintainer:** is it acceptable to ship this as a documented caller change in
  a minor release, or does it wait for a major release?
- **Prepare in either case:** update `examples/caller-deploy.yml` to show
  `permissions: { contents: write, pull-requests: write, actions: read }` at job level,
  and write the CHANGELOG migration note. Also stop hiding errors in the artifact lookup
  (`2>/dev/null || true` around `gh api … artifacts`): on a 403, emit a `::notice::`
  naming the missing `actions: read`. That part can ship now, with no permission change.

### F10: deploy delta base ⚠ DECISION (design)
- **Where:** `sf-deploy.yml:270-287` (`from="$BEFORE_SHA"`), and again at `:758`.
- **Problem:** a deploy that fails or is cancelled loses its changes from every later
  delta, and the org drifts from the branch without anyone noticing.
- **Proposed design** (confirm with the maintainer before building): after a successful
  deploy, record the deployed SHA as a lightweight ref, e.g. tag
  `cairnci/deployed/<branch>` (needs the `contents: write` the job already has), and
  force-move it. Use that ref as the delta base. If it's missing (first run), fall back to
  `github.event.before`, or better, a full deploy. Check that the ref is an ancestor of
  HEAD. If it isn't (force-push), do a full deploy. Watch the interactions:
  - quick deploy: `DELTA_FROM` feeds `baseTree` at `:~550`, so the validation's
    `baseTree` must use the same rule, or quick deploy will never match;
  - rollback (`revert-pr`/`revert-push`);
  - destructive changes; `ruleDeploy`/OmniStudio split paths.
- **Ship now regardless:** a §5d docs warning that until this lands, delta deploys are
  safe only if every push deploys successfully, with `delta: false` as the workaround.
- **Acceptance (for the design):** fail deploy N, push N+1, and N+1's delta includes N's
  changes. Cover this with an integration test, or at least a unit test of the
  base-selection logic.

---

## Suggested order and PR split

1. **PR A, security and correctness hygiene:** F6, F7, F12 (pre-flight + docs), F8's
   error-surfacing part, F10's docs warning.
2. **PR B, config and docs consistency:** F2, F3, F4, F5, F11, F13 close-out.
3. **PR C, release pinning:** F9 (`publish-tag.yml`). Test with a dry run if the workflow
   supports one; never push a real tag.
4. **After the maintainer decides:** F1, F8 permissions, F10 design, one PR each.

Each PR: update `dogfood-failures.md`, adding a **Status** line per item with the PR
link (as F13 has), add an Unreleased CHANGELOG entry, and pass CI.

## Done means

- Every open item has a merged PR or an explicit maintainer decision recorded in
  `dogfood-failures.md`.
- The docs, `examples/`, and the workflow `inputs`/`defaults` agree.
- Nothing is published or tagged. The maintainer cuts the next release.
