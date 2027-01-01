# Consumer setup

> **Not affiliated with Salesforce.** CairnCI is an independent,
> community-maintained project, not affiliated with or endorsed by Salesforce, Inc.
> "Salesforce" and "SFDX" are trademarks of Salesforce, Inc., referenced here
> nominatively only. See [`NOTICE`](../NOTICE).

CairnCI is a set of **reusable GitHub Actions workflows** plus an optional
governance action. There are two supported ways to adopt it — pick one:

| | **Path A — Reference (recommended)** | **Path B — Vendor (clone in)** |
|---|---|---|
| How | Slim caller workflows call a pinned version of CairnCI (`@v1`); a local config file controls features/behavior. | Copy a pinned version of CairnCI's workflows + actions into your own repo and call them locally. |
| You maintain | A few short caller files + `.cairnci/*.json`. | The caller files **and** the copied pipeline code. |
| Updates | Bump the `@vX` tag. | Re-copy a newer tagged version. |
| Best for | Most teams; least to maintain. | Air-gapped / strict-security orgs that must keep **all** executed CI code in-repo, reviewed and pinned (common for government). |
| External dependency on CairnCI at runtime | Yes (resolved from GitHub at run time). | No — everything runs from your repo. |

Sections 1–3 apply to **both** paths. Then do **either** §4A or §4B.

---

## 1. Prerequisites

- A Salesforce DX repo (your metadata under `force-app/`, an `sfdx-project.json`).
- One Salesforce org per deployable branch (e.g. a dev sandbox, UAT, production).
- Branching that maps each deployable branch to an org (e.g. `develop` → dev
  sandbox, `uat` → UAT, `main` → production).

## 2. Get an SFDX auth URL for each org

```bash
sf org login web --alias myorg          # one-time, interactive
# Store the org's auth URL (force://...) as the SFDX_AUTH_URL secret without
# printing it. Needs Salesforce CLI 2.136.8 or later, plus jq and the gh CLI.
sf org auth show-sfdx-auth-url --target-org myorg --json \
  | jq -r .result.sfdxAuthUrl | gh secret set SFDX_AUTH_URL
# For an Environment secret (§3), add --env <environment-name> to gh secret set.
```

`sf org display --verbose` no longer shows the URL: since CLI 2.136.8 it prints
`[REDACTED] Use 'sf org auth show-sfdx-auth-url' to view` instead. The workflows'
pre-flight check fails fast with a clear message if `SFDX_AUTH_URL` does not
start with `force://`, so a placeholder stored by mistake is caught before login.

## 3. Store the auth URL as a secret

Use **GitHub Environments** so each branch deploys to the right org and you get
deployment protection rules for free:

1. Repo **Settings → Environments → New environment**. Name it to match the
   branch (e.g. `develop`, `uat`, `main`).
2. In each environment add a secret named `SFDX_AUTH_URL` with that org's URL.
3. (Optional) Add required reviewers / wait timers on the `main` environment to
   gate production.

For validation only (PRs), a single repository-level `SFDX_AUTH_URL` secret
pointing at a sandbox is enough.

---

## 4A. Path A — Reference a pinned version (recommended)

You add small caller workflows; the heavy lifting stays in CairnCI at the
version you pin. **Which features run** is decided by which callers you add;
**how they behave** is controlled by inputs and/or a committed config file (§6).

1. Copy the example callers into your repo's `.github/workflows/`:
   - [`examples/caller-validate.yml`](../examples/caller-validate.yml) — validate on PR.
   - [`examples/caller-deploy.yml`](../examples/caller-deploy.yml) — deploy on merge.
   - For the optional governance gate and other add-ons, see
     [CairnCI-Extensions](https://github.com/Fossiltalk/CairnCI-Extensions).
2. **Pin the version.** Each caller references a released tag, e.g.
   `uses: Fossiltalk/CairnCI-Public/.github/workflows/sf-validate.yml@v1`. Use a
   major tag (`@v1`) for automatic minor updates, or pin to an exact tag/commit
   SHA for maximum reproducibility (recommended for production/government).
3. (Optional) Add [`examples/config.json`](../examples/config.json) at
   `.cairnci/config.json` to control behavior in-repo (§6).

A minimal validate caller:

```yaml
name: Salesforce Validate
on:
  pull_request:
    paths: ["force-app/**"]
jobs:
  validate:
    uses: Fossiltalk/CairnCI-Public/.github/workflows/sf-validate.yml@v1
    secrets:
      SFDX_AUTH_URL: ${{ secrets.SFDX_AUTH_URL }}
```

> **Pass `SFDX_AUTH_URL` explicitly, as above.** GitHub's `secrets: inherit`
> only reaches reusable workflows in the **same organization or enterprise**.
> Your repo is almost certainly owned by a different account than
> `Fossiltalk/CairnCI-Public`, and there `inherit` silently passes nothing (the
> run fails pre-flight with "SFDX_AUTH_URL secret is empty or not set").
> Explicit mapping works for every owner. `secrets: inherit` remains fine for
> repos under the same owner as CairnCI.
>
> **Environment-scoped secrets still work.** When you set the `environment`
> input, the reusable workflow's job is bound to that GitHub Environment, and an
> `SFDX_AUTH_URL` secret stored on it takes precedence over the value you pass.
> (GitHub Environments on private repos need GitHub Pro, Team or Enterprise; on
> GitHub Free, use a repository secret and leave `environment` empty.)

To **enable a feature**, add its caller; to **disable** one, remove that caller
file. To turn an optional job on/off without removing the file, gate it with an
`if:` or a repo variable.

---

## 4B. Path B — Vendor a pinned version into your repo

Use this when policy requires every line of executed CI to live in your own repo,
reviewed and pinned (no external action references at run time).

1. **Copy a specific tagged version** of CairnCI's pipeline into your repo,
   preserving paths:
   - `.github/workflows/sf-validate.yml`
   - `.github/workflows/sf-deploy.yml`
   - `.github/actions/extension-caller/` (the workflows call it at every
     extension phase)

   For example, from a checkout of
   [`Fossiltalk/CairnCI-Public`](https://github.com/Fossiltalk/CairnCI-Public)
   at tag `v1.4.0` (`git clone --branch v1.4.0 https://github.com/Fossiltalk/CairnCI-Public.git`):

   ```bash
   # run from the root of YOUR repo; SRC points at a CairnCI-Public checkout @ the tag
   SRC=/path/to/CairnCI-Public
   mkdir -p .github/workflows .github/actions
   cp "$SRC/.github/workflows/sf-validate.yml" .github/workflows/
   cp "$SRC/.github/workflows/sf-deploy.yml"   .github/workflows/
   cp -R "$SRC/.github/actions/extension-caller" .github/actions/
   # Point the workflows at your copy of the extension caller instead of CairnCI-Public.
   sed -i.bak 's#Fossiltalk/CairnCI-Public/\.github/actions/extension-caller@[^[:space:]]*#./.github/actions/extension-caller#' \
     .github/workflows/sf-validate.yml .github/workflows/sf-deploy.yml
   rm .github/workflows/*.bak
   echo "vendored from Fossiltalk/CairnCI-Public@v1.4.0" > .github/CAIRNCI_VERSION
   ```

   Record the version you copied (the `CAIRNCI_VERSION` marker above) so
   audits and future updates know exactly what's running. Optional extensions
   (e.g. the field gate) can be vendored the same way from
   [CairnCI-Extensions](https://github.com/Fossiltalk/CairnCI-Extensions).

2. **Add caller workflows that reference the copies locally** (note `./` instead
   of `Fossiltalk/CairnCI-Public/...@v1`). The example callers are ready
   templates: copy them and change each `uses:` line to the local `./` path:
   - [`examples/caller-validate.yml`](../examples/caller-validate.yml)
   - [`examples/caller-deploy.yml`](../examples/caller-deploy.yml)

   ```yaml
   # .github/workflows/sf-validate.yml (your caller)
   name: Salesforce Validate
   on:
     pull_request:
       paths: ["force-app/**"]
   jobs:
     validate:
       uses: ./.github/workflows/sf-validate.yml   # local copy, pinned by what you vendored
       secrets: inherit
   ```

3. (Optional) Add `.cairnci/config.json` exactly as in Path A (§6) — the
   resolution logic is identical.

4. **Updating:** re-copy the workflows/actions from a newer CairnCI tag and
   review the diff in a PR. Because there are no external `@vX` references, your
   pinned version is simply "whatever you last copied."

> Local `./` references resolve against **your** repo's checkout, which is why
> vendoring works without any cross-repo plumbing. The reusable workflows
> reference one composite action, `extension-caller`, which step 1 copies and
> points at your local copy.

---

## 5. How it behaves (both paths)

- **On every PR**: generates a delta of only the changed metadata, runs a
  **check-only** `sf project deploy validate` with `RunLocalTests`, and publishes
  the validation job-id as an artifact.
- **On merge to a deployable branch**: looks for a validation of **exactly**
  this change and, if it finds one, runs a **quick deploy** (no re-running
  tests). A validation qualifies only when it checked the same source tree as
  the branch's new HEAD, against the same base tree the deploy diffs from, in
  the same delta/destructive mode, and was produced by a run of this
  repository itself (never a fork PR). That holds for a merge, squash or rebase
  of an up-to-date PR. Otherwise — the base moved after validation, several PRs
  landed in one push, the validation expired (~10 days), or the token could
  not list artifacts — it falls back to a full deploy. It never deploys a
  validation of different content.

> **Deploy permissions.** The deploy job requests `contents: write`,
> `pull-requests: write` (rollback, §5a) and `actions: read` (listing the PR's
> validation artifacts, which private repositories require). A reusable
> workflow gets no more than its caller job grants, so **if your deploy caller
> sets a `permissions:` block, it must list all three** — otherwise GitHub
> rejects the run before it starts, with an error like *"The nested job
> 'deploy' is requesting 'actions: read', but is only allowed 'actions:
> none'"*. With no block, the job gets your repository's default token
> permissions: the permissive (read and write) default covers all three; the
> restricted default does not, so set the block:
>
> ```yaml
> jobs:
>   deploy:
>     uses: Fossiltalk/CairnCI-Public/.github/workflows/sf-deploy.yml@v1
>     permissions:
>       contents: write
>       pull-requests: write
>       actions: read
>     secrets:
>       SFDX_AUTH_URL: ${{ secrets.SFDX_AUTH_URL }}
> ```
>
> If the token still can't list artifacts, the run logs a `::notice::` naming
> `actions: read` and runs a full deploy instead.

### 5a. Roll back the merge if a deploy fails (optional)

Validation can pass yet the real deploy still fail (timeouts, org-state drift,
row-lock errors, etc.). Salesforce rolls back the **org** for the deploy that
failed, but your **git branch** still contains the merged change that never
landed.

> **Split deploys are not atomic.** With `ruleDeploy` (rule deactivate → deploy
> → activate) or OmniStudio-first, the earlier steps are separate deploys that
> have already committed when a later one fails: rules can be left
> **inactive**, and OmniStudio metadata stays **live**. The job then fails with
> an error and lists exactly what was left changed in the job summary; a git
> rollback does not undo those org changes.

Set `rollback-strategy` (input or config) to re-align git with the org:

- `none` (default) — do nothing.
- `revert-pr` — open a PR that reverts the merged change(s). **Recommended for
  protected branches** (where Actions can't push directly).
- `revert-push` — push the revert straight to the branch. Requires the branch to
  allow pushes from `GITHUB_TOKEN`.

The revert handles all merge strategies (merge commit, squash, rebase). The
deploy job still reports failure so the problem stays visible.

**Permissions:** rollback needs the workflow token to have `contents: write`
(and `pull-requests: write` for `revert-pr`). Ensure your repo's
**Settings → Actions → General → Workflow permissions** is set to *Read and
write*, or grant it in your caller workflow (with `actions: read`, see §5) — the
reusable workflow can't exceed what your repo allows.

### 5b. Matching and duplicate rule deployments (optional)

Salesforce enforces two hard limits on active duplicate management rules:

- **Max 5 active matching rules per object**
- **Max 5 active duplicate rules per object**

More importantly, **you cannot update a matching or duplicate rule while it is active** — Salesforce rejects the deploy outright. The required sequence is: deactivate → update → reactivate. Without this, any delta deploy that touches `MatchingRule` or `DuplicateRule` metadata will fail if those rules are currently active in the target org.

Set `ruleDeploy: true` (in config or via the `rule-deploy` input) to enable a 3-step deployment path for these types:

1. **Deactivate** — the changed rules are deployed with their status forced to `Inactive`. Other metadata is untouched at this point.
2. **Deploy main** — all other changed metadata deploys normally. The rules are safely inactive in the org.
3. **Activate** — the rules are deployed again with their actual intended changes and final status from source.

The feature also queries the org's Tooling API before deploying and raises a **warning** when any affected object is approaching the 5-rule limit and an **error** when it is already at the limit, blocking the deploy before anything is changed in the org.

**Constraints:** `ruleDeploy` only applies in delta mode (`delta: true`). In full-branch mode the rules deploy as part of the normal single-step deploy. Quick deploy (reusing the PR validation job-id) is also bypassed for runs that include rule changes, since the 3-step deploy path differs in scope from what was validated — the workflow falls back to a full deploy automatically.

```json
{ "ruleDeploy": true }
```

### 5c. Validate against a fresh scratch org (optional)

By default validation runs against the org from the `SFDX_AUTH_URL` secret. Set
`org-mode: scratch` on the **validate** caller to validate against a fresh
**scratch org** instead: the job logs in to your Dev Hub, creates a scratch org
from your definition file (1-day lifetime), validates, then deletes the org and
logs out of the Dev Hub, even when the validation fails. Useful when you have no
sandbox to validate against (for example a Developer Edition Dev Hub), or when
the org you deploy to should only ever be touched by merged code.

**Scratch orgs are validate-only.** `sf-deploy.yml` always deploys to the org of
`SFDX_AUTH_URL`; there is no scratch deploy target.

You need:

- A **`DEVHUB_SFDX_AUTH_URL`** secret: the auth URL of an org with Dev Hub
  enabled (get it as in §2, with the Dev Hub's alias). `SFDX_AUTH_URL` is not
  used in scratch mode. Map it explicitly, as for `SFDX_AUTH_URL` (§4A), since
  `secrets: inherit` does not cross owners.
- A scratch definition file in the repo: `scratch-def-file`, default
  `config/project-scratch-def.json`.

```yaml
jobs:
  validate:
    uses: Fossiltalk/CairnCI-Public/.github/workflows/sf-validate.yml@v1
    with:
      org-mode: scratch
      # scratch-def-file: config/project-scratch-def.json
      # scratch-permission-sets: My_App_User My_App_Admin
    secrets:
      DEVHUB_SFDX_AUTH_URL: ${{ secrets.DEVHUB_SFDX_AUTH_URL }}
```

**Permission sets.** In a new org, nobody is assigned your permission sets, so
Apex tests that rely on custom field, object or class access (`WITH USER_MODE`,
`Security.stripInaccessible`, custom permissions) can fail there even though
they pass in your usual org. List the sets in `scratch-permission-sets` (API
names, separated by spaces or commas). The job then deploys `source-dir` to the
scratch org without tests, assigns the sets to the org's admin user, and runs
the normal validation with its tests and coverage gate. The extra deploy makes
the run longer, so leave the input empty if your tests don't need it. Nothing is
ever deployed or assigned in the `SFDX_AUTH_URL` org by this input.

Because the source is deployed twice, avoid combining this input with **active**
matching rules in `source-dir`: Salesforce rejects updates to active rules (§5b).

What changes in scratch mode:

- **Always full-branch.** A new scratch org is empty, so the whole `source-dir`
  is validated: `delta`, `allowDestructiveChanges` and `ruleDeploy` are forced
  off (with a warning if you asked for them). There is nothing to delete and no
  active rule to work around in an empty org. Deletions in a PR are therefore
  not checked until the deploy. The OmniStudio-first split is a
  deploy feature and does not apply to validation.
- **No quick deploy.** A scratch validation is never uploaded as an
  `sf-validation-*` artifact, and `sf-deploy.yml` refuses any validation marked
  `orgMode: scratch`, so merging always runs a full deploy against the real org.
- **Dev Hub limits apply.** Every run, including every push to an open PR,
  creates one scratch org. Salesforce's
  [documented allocations](https://developer.salesforce.com/docs/platform/sfdx-dev/guide/sfdx-dev-scratch-orgs-editions-and-allocations.html)
  (checked January 2027) depend on the Dev Hub's edition, and the daily count is
  a rolling 24-hour window shared by every repository using that Dev Hub:

  | Dev Hub edition | Active | Created per 24 hours |
  |---|---|---|
  | Developer Edition or trial | 3 | 6 |
  | Enterprise | 40 | 80 |
  | Unlimited, Performance | 100 | 200 |

  Deleting an org frees an active slot but not a daily one. On a Developer
  Edition Dev Hub, add a `concurrency` group to the caller so runs for the same
  PR don't overlap. Orgs that fail to delete expire after one day.
- Extensions in the validate phases run against the scratch org.

### 5d. Delta vs. full-branch deploys (optional)

By default (`delta: true`) only the metadata that changed is validated/deployed,
using [sfdx-git-delta](https://github.com/scolladon/sfdx-git-delta) — fast, and
the common case. Set the `delta: false` input, or `allowDeltaDeploys: false` in
the config file (§6; `delta` is accepted there as an alias), to validate/deploy the
**entire `source-dir`** instead. In full-branch mode the sfdx-git-delta plugin is
not installed or used at all, unless `allowDestructiveChanges` is on: it then
only detects deleted metadata.

See the `rule-deploy` section (§5b) for a related constraint; that feature also requires delta mode.

#### Where a delta starts (`deltaBase`)

By default (`deltaBase: last-deploy`) a deploy diffs from **the last commit that
this workflow deployed successfully** to the branch's org, not from the
previous push. So if deploy N fails, or GitHub's concurrency handling cancels
it, push N+1 deploys N's changes as well, and the org does not drift from the
branch.

- **How it is recorded.** After a deploy succeeds (a quick deploy, a normal
  deploy, or every phase of a split `rule-deploy` / OmniStudio deploy), the
  workflow force-moves the lightweight tag `cairnci/deployed/<branch>` to the
  deployed commit. The branch name is encoded so it is a safe ref name: `%`
  becomes `%25`, then `/` becomes `%2F` (`release/1.2` →
  `cairnci/deployed/release%2F1.2`). A failed, partial or cancelled deploy never
  moves it. The tag only ever moves forward: the push is a compare-and-swap
  (`--force-with-lease`), and it is skipped with a notice if the tag is not an
  ancestor of the deployed commit (for example a newer run already moved it).
  A run that deployed nothing because nothing changed still records.
- **No usable tag: one full deploy.** If the tag does not exist yet (the first
  run after upgrading), or it is no longer an ancestor of the pushed commit (a
  force-push rewrote history), the run deploys the **whole `source-dir`** with
  a `::notice::`, then records the tag. To skip that one-off full deploy, seed
  the tag yourself at the commit you know the org matches:
  `git push origin <sha>:refs/tags/cairnci/deployed/<encoded-branch>`.
  A full run still detects deletions only within the push
  (`github.event.before..HEAD`), as before.
- **Validation uses the same base.** A PR validation diffs from the target
  branch's tag when it exists and is an ancestor of the PR head; otherwise it
  diffs from the merge base. That keeps the validated delta equal to the
  delta the deploy will run, so the quick deploy can match. If another deploy
  moves the tag between the validation and the deploy, the deltas differ, and
  the deploy runs normally instead of quick-deploying: slower, never wrong.
- **Rollback** (`rollback-strategy`, §5a) still reverts only this push
  (`github.event.before..HEAD`). Commits from earlier, failed deploys stay on
  the branch; since the tag did not move for them, the next deploy retries
  them.
- **Permissions and rulesets.** Pushing the tag uses the job's `GITHUB_TOKEN`
  with the `contents: write` the deploy already needs (it does not trigger
  other workflows). A tag ruleset that blocks creating or updating
  `cairnci/deployed/*` makes the push fail: the deploy still passes, with a
  `::warning::`, and the next run falls back to a full deploy. Exempt that
  pattern, or allow GitHub Actions to bypass the ruleset.
- **Opting out.** Set `delta-base: push` (or `deltaBase: "push"` in the config
  file) to keep the v1.4.0-and-earlier behavior: the delta starts at the previous push
  and no tag is written. A run that is not for a branch (a tag or
  `workflow_dispatch` on a tag) also uses the previous push. In that mode,
  failed or cancelled deploys drop out of later deltas, so re-run a full
  deploy after one.

> sfdx-git-delta is an unsigned Salesforce CLI plugin. Rather than auto-answering
> the install prompt, the pipeline adds it to the CLI's
> `unsignedPluginAllowList.json` so it installs without prompting. (See the
> [Salesforce allowlist docs](https://developer.salesforce.com/docs/atlas.en-us.sfdx_setup.meta/sfdx_setup/sfdx_setup_allowlist.htm).)

### 5e. OmniStudio Standard Runtime deployments (optional)

This does not apply to OmniStudio for Managed Packages (`vlocity_cmt` namespace).

Salesforce and community guidance is that OmniStudio Standard Runtime content
should deploy in its own step, **before** the rest of the metadata, when using
the Metadata API path: the deploy moves the component definitions correctly, but
components that reference each other (and anything that reads them at runtime)
behave more predictably when they land ahead of dependent metadata, and the
post-deploy cache/activation refresh tooling expects them in place first.

Set `omnistudioStandardRuntimeFirst: true` (in config or via the
`omnistudio-standard-runtime-first` input) to enable a 2-step deployment path:

1. **Deploy OmniStudio first** — changed `OmniScript`,
   `OmniIntegrationProcedure`, `OmniDataTransform`, and `OmniUiCard` metadata
   deploys in its own step. This package never contains Apex, so no tests run.
2. **Deploy main** — all other changed metadata deploys normally, with the
   configured test level.

Only those four *content* types are pulled forward. The adjacent OmniStudio
config/tracking types (`OmniInteractionConfig`, `OmniInteractionAccessConfig`,
`OmniStudioSettings`, `OmniSupervisorConfig`, `OmniTrackingComponentDef`,
`OmniTrackingGroup`, `OmniExtTrackingDef`, `OmniExtTrackingEventDef`) are
settings rather than content and stay in the main deploy.

Note that deploying is not the whole story for Standard Runtime OmniStudio:
the Metadata API keeps each component's active/compiled state from the source
org, so a deployed component may still need a cache/activation refresh before
end users see it. That refresh is out of scope for the deploy workflow.

**Constraints:** `omnistudioStandardRuntimeFirst` only applies in delta mode
(`delta: true`), the same as `ruleDeploy` (§5b). In full-branch mode everything
deploys as one step. Quick deploy (reusing the PR validation job-id) is also
bypassed for runs that include OmniStudio changes, since a quick deploy replays
the validated single-transaction deploy and cannot honor the ordering — the
workflow falls back to a full deploy automatically. Both flags can be combined;
the order is then: deactivate rules → OmniStudio → main → activate rules.

```json
{ "omnistudioStandardRuntimeFirst": true }
```

---

## 6. Configuration: inputs and/or a config file

You can configure behavior two ways, and **mix them freely** (works the same in
both adoption paths):

- **Workflow inputs** — the `with:` block in your caller workflow. Best for a
  setting that differs per caller or that you want visible right next to the
  trigger.
- **A committed config file** — `.cairnci/config.json` in your repo. Best
  for project-wide settings you want version-controlled and reviewed in PRs
  (ideal for audit/change-control). See [`examples/config.json`](../examples/config.json).

**Precedence: explicit input → config file → built-in default.** An input only
"wins" when you actually set it (the overridable inputs default to empty = unset),
so leaving an input out lets the config file supply it. With neither, the
built-in default applies.

Structural settings — `runs-on`, `environment`, and the `on:` triggers — are
evaluated before any step runs, so they **must** stay in the caller workflow
(they can't come from the file). The config file covers behavioral settings.
One file serves both workflows; each reads the keys that apply to it:

| Config key | Input | Default | Read by |
|---|---|---|---|
| `sourceDir` | `source-dir` | `force-app` | validate, deploy |
| `allowDeltaDeploys` | `delta` | `true` | validate, deploy |
| `deltaBase` | `delta-base` | `last-deploy` | validate, deploy |
| `allowDestructiveChanges` | `allow-destructive-changes` | `false` | validate, deploy |
| `testLevel` | `test-level` | `RunLocalTests` | validate, deploy |
| `tests` | `tests` | `""` | validate, deploy |
| `wait` | `wait` | `60` | validate, deploy |
| `ruleDeploy` | `rule-deploy` | `false` | validate, deploy |
| `minCoverage` | `min-coverage` | `75` | validate |
| `noTestsRun` | `no-tests-run` | `warn` | validate |
| `rollbackStrategy` | `rollback-strategy` | `none` | deploy |
| `omnistudioStandardRuntimeFirst` | `omnistudio-standard-runtime-first` | `false` | deploy |

`delta` is accepted in the file as an alias for `allowDeltaDeploys` (if both
are set, `allowDeltaDeploys` wins, with a warning). Any other key, apart from
`$comment`, is ignored with a `::warning::` in the run log, so a typo does not
pass silently.

Optional extensions follow the same precedence with their own config files —
e.g. the field gate's `.cairnci/field-policy.json` (see
[CairnCI-Extensions](https://github.com/Fossiltalk/CairnCI-Extensions)).

## 7. Inputs (all optional)

| Input            | Default          | Notes |
|------------------|------------------|-------|
| `source-dir`     | `force-app`      | Your SFDX source directory. |
| `delta`          | `true`           | `true` = only changed metadata (sfdx-git-delta); `false` = whole `source-dir`. See §5d. |
| `delta-base`     | `last-deploy`    | Where a delta starts. `last-deploy` = the last successful deploy, tracked in the tag `cairnci/deployed/<branch>`; `push` = the previous push (v1.4.0 and earlier). Config key `deltaBase`. See §5d. |
| `test-level`     | `RunLocalTests`  | `NoTestRun` / `RunSpecifiedTests` / `RunRelevantTests` (Beta) / `RunLocalTests` / `RunAllTestsInOrg`. See "Coverage and test levels" below. |
| `tests`          | `""`             | Space/comma separated classes when `RunSpecifiedTests`. |
| `node-version`   | `22`             | @salesforce/cli 2.142+ needs Node >= 22.10; sfdx-git-delta needs >= 20. |
| `sf-cli-version` | `2.142.7`        | Pinned for a reproducible toolchain; moved by the toolchain bump workflow after the compatibility probe passes. npm dist-tag or exact version. |
| `sgd-version`    | `6.31.0`         | Pinned like `sf-cli-version`. sfdx-git-delta dist-tag or exact version. |
| `runs-on`        | `["ubuntu-latest"]` | JSON array string. Self-hosted: `'["self-hosted","linux"]'`. |
| `wait`           | `60`             | Minutes to wait for the org job. |
| `environment`    | `""`             | GitHub Environment whose `SFDX_AUTH_URL` the job uses (and, for deploy, its protection rules). |
| `rollback-strategy` | `none` (deploy only) | `none` / `revert-pr` / `revert-push`. See §5a. |
| `org-mode`       | `auth-url` (validate only) | `auth-url` = the `SFDX_AUTH_URL` org; `scratch` = a 1-day scratch org from the `DEVHUB_SFDX_AUTH_URL` Dev Hub, deleted after the run. Full-branch only, never quick-deployed. See §5c. |
| `scratch-def-file` | `config/project-scratch-def.json` (validate only) | Scratch definition file used when `org-mode: scratch`. |
| `scratch-permission-sets` | `""` (validate only) | Space/comma separated permission set API names to assign before the tests when `org-mode: scratch`. Deploys `source-dir` to the scratch org first. See §5c. |
| `min-coverage`   | `75` (validate only) | Minimum org-wide Apex coverage % required to pass. |
| `no-tests-run`   | `warn` (validate only) | `warn` / `fail`: what to do when the validation should have run Apex tests but ran none. See "Coverage and test levels" below. |
| `rule-deploy`    | `false`          | `true` = 3-step path for MatchingRule/DuplicateRule (deactivate → update → activate). Delta mode only. See §5b. |
| `omnistudio-standard-runtime-first` | `false` (deploy only) | `true` = OmniStudio Standard Runtime content deploys in its own step ahead of the rest. Delta mode only. See §5e. |
| `allow-destructive-changes` | `false` | `true` = include deleted metadata (destructive changes). Config key `allowDestructiveChanges`. |
| `config-file`    | `.cairnci/config.json` | Path to the optional JSON config file. |
| `extensions-config-file` | `.cairnci/extensions.json` | Source-tracked extension hooks. See [extensions](extensions.md). |
| `cache-toolchain` | `true`          | Cache the installed CLI and sfdx-git-delta in the Actions cache (keyed by OS, architecture and versions). Org auth is never cached. Set `false` on persistent self-hosted runners. See §8. |

### Coverage and test levels

The validate workflow's coverage gate follows the test level, so a change
with no Apex is never blocked for lacking coverage.

| Test level | What the gate does |
|---|---|
| `NoTestRun` | Nothing to check. |
| `RunLocalTests`, `RunAllTestsInOrg` | The org's tests run whatever the change holds, so coverage is always checked against `min-coverage`, a custom-field-only change included. If no tests ran at all (an org with no local tests), the gate warns, or fails with `no-tests-run: fail`. |
| `RunSpecifiedTests`, `RunRelevantTests` (Beta) | Tests are scoped to the change. A change with no Apex classes or triggers passes quietly. A change with Apex is checked against `min-coverage`; if no tests ran, the gate warns, or fails with `no-tests-run: fail`. |

Salesforce returns coverage with the validation result whenever tests run, so
nothing extra needs turning on. In full-branch mode (`delta: false`) "the
change" is the whole `source-dir`.

## 8. Runners

Works on GitHub-hosted and self-hosted Linux runners. On self-hosted runners the
toolchain install detects an existing `sf`/`sfdx-git-delta` at the requested
version and skips reinstalling. Self-hosted runners that are not GitHub-hosted
should have `git`, `node`, `npm`, `unzip`, and (for quick-deploy reuse) the `gh`
CLI available; if `gh` is missing the deploy job simply runs a full deploy.

On a persistent self-hosted runner the toolchain is already installed, so the
Actions cache only costs upload time and cache quota: pass
`cache-toolchain: false`. Either way, a job that logged in logs out of the
target org in a final `if: always()` step and clears the global `target-org`
default, so no org auth is left in the runner user's `~/.sf` / `~/.sfdx` after
a job. Jobs on one runner share that home directory
and the `target-org` alias, so do not run two CairnCI jobs at once under the
same runner user.

## 9. Optional extensions

Opt-in add-ons such as the field permission-set governance gate live in
[CairnCI-Extensions](https://github.com/Fossiltalk/CairnCI-Extensions).
