# CI/CD and quality gates

Aggressive Blocks is developed and tested against WordPress VIP Coding Standards. That is demonstrated by automated checks, not by a certification claim.

This document is the contract between local development, GitHub Actions, and the protected `main` branch.

## Supported versions

| Surface | Version | Enforced by |
| --- | --- | --- |
| PHP floor | 8.3 | plugin header, `composer.json`, `phpstan.neon`, `bin/ci/.wp-env.json` |
| WordPress floor | 7.0+ | plugin header, floor lane (`pnpm ci:floor`) on WordPress 7.0 with PHP 8.3 |
| Primary CI WordPress | 7.1.2 | `bin/ci/.wp-env.json` |
| Browsers | Chromium: every E2E test. WebKit: tests tagged `@webkit` (focus and `inert`, `<dialog>`, scroll and scroll-driven animation, pointer input, reduced motion) | `playwright.config.ts` |
| Node | 24.18.0 | `.node-version`, `bin/ci/node.sh`, workflow `NODE_VERSION` |
| pnpm | 11.21.0 | `packageManager` |

The scheduled PHP compatibility jobs test PHP 8.4 and 8.5 on WordPress 7.0 and 7.1, and PHP 8.6 on WordPress 7.2. PHP compatibility and WordPress Beta/RC are advisory checks.

## Merge gates

Required check names are a small stable set. The branch ruleset must require exactly these:

* **CI Summary** — aggregate of the `CI/CD Pipeline` workflow
* **Actionlint** — workflow syntax
* **Zizmor** — workflow security
* **PR Policy** — Conventional Commit title and fail-closed auto-merge
* **CodeQL** — native code-scanning rule for authored JavaScript/TypeScript

Do not add dozens of job names to branch protection. The summary job is the merge contract for the pipeline.

On production-code changes the pipeline runs these lanes:

1. Change classification (`bin/ci/classify-changes.mjs`)
2. Frontend lane (`pnpm ci:frontend`)
3. i18n lane (`pnpm ci:i18n`): builds first, because script strings are extracted from `build/` so `make-json` catalogs match the enqueued files
4. Canonical production build (`pnpm ci:build`), then the frontend asset budgets
5. PHP lane (`pnpm ci:php`) against the same build artifact
6. Checkout browser smoke against WordPress + this plugin + Twenty Twenty-Five (editor, asset loading, and independent-site setup)
7. Allowlist ZIP (`pnpm ci:package`)
8. Artifact acceptance: install that ZIP and run the complete browser suite (`pnpm ci:artifact`)
9. WordPress floor: install that ZIP on the declared minimum WordPress and PHP (`pnpm ci:floor`)
10. Visual regression: screenshot canonical block states from that ZIP (`pnpm ci:visual`)

Lanes wait only for the inputs they use. After classification, the frontend, i18n and build lanes start together. Once the build is uploaded, PHP, checkout smoke and packaging start together, and artifact acceptance, the WordPress floor and visual regression follow packaging. Nothing is dropped by running in parallel: the summary job and the release job each require every lane to pass.

Artifact acceptance runs in two parallel shards (`AA_E2E_SHARD=1/2`, `2/2`). Each shard starts its own WordPress and runs one worker. Playwright keeps each spec file in one shard. Locally, `pnpm ci:e2e` runs the complete suite against the checkout and `pnpm ci:artifact` runs it against the ZIP. The CI checkout smoke and ZIP lanes retry the WordPress test repository clone on transient HTTP failures during setup.

Documentation-only and translation-only diffs skip expensive lanes. The summary job still fails if a required lane is skipped when it should have run.

## Local equivalents

| Gate | Local command |
| --- | --- |
| Full merge rehearsal | `pnpm qa` |
| Fast pre-push subset | `pnpm qa:fast` |
| Frontend lint/type/unit/contracts/audit | `pnpm ci:frontend` |
| PHPCS + VIPCS + PHPStan + PHPUnit | `pnpm ci:php` |
| i18n POT/catalog check | `pnpm ci:i18n` or `pnpm i18n:check` |
| Production build | `pnpm ci:build` |
| Checkout smoke (Docker) | `pnpm ci:e2e:smoke` |
| Full isolated E2E (Docker) | `pnpm ci:e2e` |
| E2E against the Studio site | `pnpm test:e2e:studio` |
| Build and verify a local test ZIP | `pnpm ci:package` |
| ZIP install proof | `pnpm ci:artifact` |
| Declared WordPress/PHP floor | `pnpm ci:floor` |
| Screenshot and page-speed regression | `pnpm ci:visual` (`AB_VISUAL_UPDATE=1` rewrites the baselines) |
| PHPUnit only | `pnpm test:php` |
| Tool/contract tests | `pnpm test:tools` |
| Full dependency advisory audit | `pnpm ci:audit` |

Day-to-day development uses WordPress Studio. `pnpm qa:fast` is the local pre-push check and does not start containers. `pnpm qa` rehearses the containerized CI lanes: it routes through the same pinned Node as Actions (`bin/ci/node.sh`) and then `bin/ci/verify.sh`.

`pnpm test:e2e:studio` runs the Playwright suite against the Studio site that serves this checkout, with no Docker. `bin/local/studio-e2e.sh` finds the site, logs in with Studio's auto-login URL, and for the length of the run switches to Twenty Twenty-Five and hides the admin bar. It records both first and restores them afterwards, even after a killed run. The site must opt in once with `touch <site>/.aggressive-blocks-e2e-site`. It runs other plugins and its own theme, so a local pass is a fast signal; the wp-env lane in CI remains the release proof.

## Independent-site proof

`bin/ci/.wp-env.json` maps only this plugin. E2E activates Twenty Twenty-Five. Aggressive Apparel and WooCommerce are not installed.

Artifact acceptance installs the generated ZIP into a second wp-env that does **not** map plugin source. A green artifact lane means the packaged plugin works without the source checkout or the source theme.

## Frontend assets

`pnpm ci:build` ends with `bin/check-bundle-size.mjs`. Every script module and stylesheet a visitor can download (block view modules, block stylesheets and their RTL copies, the debug chunks, the debug overlay stylesheet) has a gzip budget in `bin/bundle-budgets.json`. Each budget is the size measured when it was set plus about 15%: room for ordinary changes, but not for a new dependency. The check fails when:

* a file grows past its budget;
* the build emits a frontend asset with no budget, so a new block has to add one;
* a budgeted file disappears, so a renamed output cannot escape its budget;
* a view module imports anything but `@wordpress/interactivity`.

Raise a budget only for a deliberate change, and say why in the commit.

Block assets load through `block.json` and WordPress's on-demand block asset loading; the plugin has no loader of its own. `tests/e2e/asset-loading.spec.ts` checks this as an anonymous visitor. A page of core blocks requests, links, inlines, and import-maps nothing from the plugin, and a page with one Modal loads only the Modal's stylesheet and view module.

## WordPress floor

`Requires at least` and `Requires PHP` in the plugin header are claims. The floor lane (`bin/ci/wp-floor.sh`) proves them on every code change, since the primary environment runs a newer WordPress.

It reads both values from the header. It installs the release ZIP on the first release of that WordPress branch (7.0 means 7.0.0) and checks that CI runs on the declared PHP version (8.3). It also checks:

* the plugin activates on Twenty Twenty-Five, and every block in `build/blocks-manifest.php` registers;
* `independent-site.spec.ts` and `copyright.spec.ts` pass: the blocks are in the inserter and the server-rendered Copyright block renders;
* `hero-carousel.spec.ts` passes. Its deep links depend on WordPress 7.0 writing a dynamic block's anchor as its `id`, which is why the floor is 7.0. On 6.9 the deep-link and autoplay tests fail, and WordPress refuses to install the ZIP.
* PHP logs no error, warning, notice, or deprecation.

Raising the floor means changing the header (and `readme.txt`); the lane then tests the new branch. Lowering it only works if this lane passes there.

The floor and visual lanes run WordPress natively (`bin/ci/lib/native-wp.sh`), with PHP's built-in server instead of wp-env, so they also run without Docker. In Actions the database is a MySQL service; locally it is the disposable MySQL that `bin/phpunit.sh` starts from the theme checkout.

## Visual regression

`tests/visual` holds one screenshot per canonical state: Hero Carousel, Ticker, Card Flip front and back, Split Story, Horizontal Scroll at its first slide, and an open Modal. Hero, Split Story, Horizontal Scroll and the Modal also run at a phone viewport, where their layout changes. Animate On Scroll and Parallax are left out: at rest, and under reduced motion, they are plain content, and their behavior is already covered by E2E.

A screenshot only means something if the environment that made its baseline is the one that checks it. So `pnpm ci:visual` (`bin/ci/visual.sh`) never runs in the Studio or wp-env lanes. It installs the release ZIP on the primary CI WordPress with Twenty Twenty-Five, natively, and captures in Playwright's Chromium with fixed viewports, reduced motion, finished animations, loaded web fonts, and fixed content with no images. The comparison uses Playwright's default per-pixel tolerance and allows no differing pixels. Three fresh runs matched their baselines exactly, and a one-rule CSS change failed only the screenshot it touched.

It is a required lane in `ci.yml`, under the CI Summary. Baselines made locally on Ubuntu 24.04 have matched the runners exactly. If they ever stop matching, dispatch `.github/workflows/update-visual-baselines.yml` to regenerate them on a runner, then review and commit the images it uploads.

When a change is meant to look different, run `AB_VISUAL_UPDATE=1 pnpm ci:visual`, look at every rewritten image, and commit them with the change.

Dispatch CI with `visual_image_pilot: true` and `publish: false` to compare the normal visual job against the pinned Playwright image on the same run. Both comparisons use the committed baselines. The image must match `@playwright/test` and pass the same screenshot and page-speed checks before adoption.

## Page speed

The same lane runs `tests/visual/performance.spec.ts` on a page that uses every block, from the release ZIP, with motion on (desktop Chromium). It reads the browser's own layout-shift, long-task and event-timing observers, and fails when:

* loading and scrolling the page shifts layout by more than 0.01 CLS. The Core Web Vitals "good" limit is 0.1, but blocks should shift nothing;
* load blocks the main thread for more than 200 ms (Total Blocking Time) with the CPU slowed 4x, as Lighthouse's mobile run does;
* any block control (hero pause and next, card flip, modal open and close) takes more than 200 ms to respond, the Interaction to Next Paint "good" limit, at full CPU speed.

Measured when set: 0-17 ms blocking, 0.0001 CLS, and 40-88 ms for the slowest interaction. Interactions are not throttled because closing the Modal takes 150-184 ms at 4x, too close to the limit to decide reliably on a runner of unknown speed. Each run logs its measurements (`[budget]`), so a trend is visible before a budget breaks.

## WordPress VIP standards that CI enforces

PHPCS runs WordPress, WordPress-Core, WordPress-Docs, WordPress-Extra, and WordPress-VIP-Go. Warnings are failures. The plugin text domain is `aggressive-blocks`.

PHPCompatibility 9.x conflicts with WPCS 3 and PHPCS 3.13. Composer, PHPStan, the plugin header, and the PHP 8.3 wp-env lane enforce the PHP floor.

PHPStan runs at level 8 on `aggressive-blocks.php`, `includes/`, and `src/`. There is no giant baseline. The only documented typing exception is WordPress stub optimism (`treatPhpDocTypesAsCertain: false`).

`composer.json` has no `version` field so `composer validate --strict` stays clean. CI sets `COMPOSER_ROOT_VERSION` from the plugin header.

VIP-oriented security, filesystem, and performance contracts live in PHPUnit (`tests/Security`, `tests/Performance`, `tests/Unit/Vip`) plus VIPCS. Production PHP must not write generated files into the plugin directory or call `eval`/`unserialize`. Its only remote HTTP is the GitHub updater (see [docs/updates.md](updates.md)): admin and cron update checks, cached, bounded, and off wherever `DISALLOW_FILE_MODS` is set, as on VIP. A visitor's request never makes one.

## Manual accessibility review

Automated checks cannot judge what a screen reader announces or whether reading order makes sense. [docs/accessibility-review.md](accessibility-review.md) is the 30-minute VoiceOver and NVDA pass to run before a major release, with its results recorded in the release PR.

## Security

* CodeQL scans authored JS/TS on pull requests, `main`, and a weekly schedule. It does not replace PHP analysis.
* `pnpm audit --prod --audit-level high` is part of `ci:frontend`.
* `composer audit` runs in the PHP lane. Composer has no runtime PHP dependencies; advisories in development tools are informational.
* Dependabot opens grouped minor/patch updates and security updates, and the PR policy merges the minor and patch ones once CI is green. Scheduled majors are limited to `@wordpress/scripts` and `@wordpress/env`, grouped, and never merge themselves.
* Workflows pin third-party Actions to commit SHAs. Every checkout uses `persist-credentials: false`; `bin/ci/contracts.mjs` enforces it for every job, including the release job.
* Release ZIPs carry a signed build-provenance attestation. See [SECURITY.md](../SECURITY.md) for how to verify a download.
* Write-capable `pull_request_target` jobs check out the protected base SHA only.

## Dependency advisories

Pull requests audit production npm dependencies only, and the PHP lane's `composer audit` is informational, so a newly published advisory never blocks unrelated work. Development-tool advisories are handled by automation instead:

1. Dependabot security updates open as soon as an advisory is published. Patch and minor fixes merge themselves once CI passes.
2. Most of the development tree comes through `@wordpress/scripts` and `@wordpress/env`, which pin it. Their fixes ship in new majors, so Dependabot proposes those majors as one PR. A major needs a person: read the upstream changelog, and merge once CI is green.
3. Every Tuesday, `.github/workflows/dependency-audit.yml` runs `pnpm audit` and `composer audit` over the full lockfiles. Whatever is left goes into one issue labelled `dependency-advisories`, with each advisory's installed version, fixed version and the packages that pull it in. The issue is edited in place and gets a comment, which notifies, only when an advisory is new. It closes itself once the audit is clean. If an audit cannot run, the workflow fails and leaves the issue as it was. It installs nothing, so no dependency code runs with its issue-writing token.

To clear an advisory from the issue, update the package that pulls it in. If that package still pins a vulnerable version, add a floor to `overrides` in `pnpm-workspace.yaml` (for example `'qs@<6.16.0': ^6.16.0`), after checking that the patched version keeps the API its callers use, and record why beside it. When the fix crosses a major that a caller cannot load as it is, patch the caller with `pnpm patch`, pinned to its exact version. `pnpm ci:audit` runs the same audit locally and exits 1 while anything is open.

For coverage on PHP 8.3, the `@wordpress/env` patch verifies a pinned Xdebug archive by SHA-256 and installs it offline. Keep the patch until wp-env provides a verified installer. `bin/wp-env/xdebug.test.mjs` checks all four generated Dockerfiles and verifies that installer failures stop the build. The scheduled PHP jobs run the same test suites without code coverage.

An advisory that no published version fixes can be accepted in `ACCEPTED_ADVISORIES` in `bin/ci/dependency-audit.mjs`, with the reason it does not reach this repository. The audit asks the npm registry for the package's versions on every run and holds the advisory out only while none of them satisfies its patched range, so it is reported again, with a notifying comment, the week a fix ships. The issue lists accepted advisories beneath the open ones. Accept only what has no fix; anything with a fix gets a floor or an update.

## Release

Merging to `main` does not publish. A release is an explicit `workflow_dispatch` with `publish: true` on `main`. The release job runs only after every lane (frontend, i18n, build, PHP, E2E, package verification and artifact acceptance) succeeds.

Release planning is semantic-release's commit analyzer: `feat` plans a minor, `fix` and `perf` a patch, and a breaking change a major. A commit scoped `(ci)` never plans a release, whatever its type, because it changes nothing in the ZIP; `bin/release/release-rules.test.mjs` runs `.releaserc.json` through the analyzer to hold that. Other maintenance uses `chore`, `ci`, `test`, or `docs`, which never release.

The release tags the commit the run tested, attests the ZIP, and publishes the conventional-commit notes that release planning generated (Features, Bug Fixes, and any breaking changes).

GitHub Actions builds the versioned ZIP and checksum for releases and release recovery. Local `pnpm ci:package` builds `aggressive-blocks.zip` for testing.

The plugin declares its version in three places: the plugin header (what WordPress reads), the `AGGRESSIVE_BLOCKS_VERSION` constant (what the code reads), and the readme's `Stable tag`. Packaging stamps the release version into all three in the ZIP (`aa_stamp_version` in `bin/release/lib.sh`), and package verification fails unless they agree with each other and with the release.

The checkout keeps the version of the last release. After publishing, the `version-sync` job runs `bin/release/sync-version.sh` and opens a signed `chore(release): sync the plugin version to X` pull request from the `aggressive-ci` App. That PR merges itself once its required checks pass. A `chore` commit never plans a release. The PR policy recognizes only that exact shape (branch, bot, title, and the two files). The sync PR and its version-only push to `main` use a required lightweight verifier. It compares the entire change with the canonical stamp and confirms the latest published release has the matching ZIP and checksum. This covers the header, constant, and Stable tag without rebuilding the release. The release fails its CI Summary if the sync job does not succeed.

The `update-smoke` job (`pnpm ci:update-smoke`) also runs after publishing. It installs the released code as an old version on a clean site and requires it to update itself to the new release from GitHub, and to refuse a wrong checksum and a poisoned download cache. Before testing, it waits briefly for the public release metadata, checksum and readme. The CI Summary requires the live update and integrity tests to pass. Release dispatches have their own concurrency group, so a normal `main` push can run while a release retry waits for a runner. See [docs/updates.md](updates.md).

Recovery procedure: `.github/workflows/release-recovery.yml` with the tag to rebuild. It rebuilds from the tag, re-runs package verification and artifact acceptance, refuses to replace a published asset with different bytes, then re-attaches the ZIP.

## Scheduled informational workflows

| Workflow | Cadence | Blocks merge? |
| --- | --- | --- |
| WordPress Beta/RC | Wednesdays | No |
| PHP 8.4 / 8.5 / 8.6 compatibility | Mondays | No |
| CodeQL baseline | Mondays | Alerts via code scanning |
| Workflow security | Mondays | Same Actionlint/Zizmor checks |
| Ruleset drift | Mondays | No; fails if live rules diverge |
| Release recovery rehearsal | Tuesdays | No; fails if the latest release no longer rebuilds byte for byte |
| Dependency audit | Tuesdays | No; keeps the `dependency-advisories` issue current |

## Single-maintainer controls

The repository has one maintainer, so no pull request gets a second human review. The ruleset requires no approvals because an author cannot approve their own pull request. That gap is real; these controls narrow it rather than close it:

* Nothing reaches `main` without a pull request, the required checks, signed commits, and linear history.
* Checks test outcomes, not only their own output. The POT must cover every translated script, stylesheets must style migrated blocks, packaging must reproduce the published bytes, and Jest coverage cannot fall below its floor.
* Publishing is a separate, deliberate act: a manual dispatch through the `production` environment, never a side effect of merging.

## Failure policy

Do not make a failing check green by disabling it, lowering severity, adding a broad ignore, swallowing exit codes, or marking a required job `continue-on-error`. Fix the defect. Only the scheduled forward-compatibility workflows are non-blocking.
