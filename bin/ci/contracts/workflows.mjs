/**
 * Workflow contracts: local ↔ Actions parity, and the release path.
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { parse as parseYaml } from 'yaml';

import {
  actionReferences,
  flowSequence,
  isNewerThan,
  isPinnedAction,
  parseJobs,
  runCommands,
} from '../lib/workflow.mjs';
import {
  artifactWpEnv,
  check,
  composerJson,
  dependabotConfiguration,
  dependencyAuditWorkflow,
  packageJson,
  packageLane,
  phpForwardLane,
  phpForwardWorkflow,
  phpstanConfiguration,
  pluginHeader,
  prePushHook,
  prPolicyGithubScript,
  prPolicyScript,
  prPolicyWorkflow,
  releaseLib,
  releaseSummaryScript,
  releaseWorkflow,
  repositoryRoot,
  rulesetDriftScript,
  rulesetDriftWorkflow,
  rulesetConfiguration,
  verifyFastScript,
  verifyScript,
  wpEnv,
} from '../lib/contract-inputs.mjs';

const workflowsDirectory = path.join(repositoryRoot, '.github/workflows');
const workflowFiles = readdirSync(workflowsDirectory).filter(fileName =>
  /\.ya?ml$/u.test(fileName)
);

if (workflowFiles.length < 4) {
  throw new Error(
    `Expected at least 4 workflows, found ${workflowFiles.length}.`
  );
}

for (const fileName of workflowFiles) {
  const workflow = readFileSync(
    path.join(workflowsDirectory, fileName),
    'utf8'
  );

  for (const action of actionReferences(workflow)) {
    if (!isPinnedAction(action)) {
      throw new Error(
        `${fileName} contains an action that is not pinned to a full SHA: ${action}`
      );
    }
  }
}

const releaseJobs = parseJobs(releaseWorkflow);

const EXPECTED_RELEASE_JOBS = [
  'changes',
  'verify-version-sync',
  'release-plan',
  'dependency-review',
  'lint-frontend',
  'i18n',
  'build',
  'test',
  'e2e',
  'package',
  'artifact-acceptance',
  'wp-floor',
  'visual',
  'release',
  'version-sync',
  'update-smoke',
  'summary',
];

const missingJobs = EXPECTED_RELEASE_JOBS.filter(job => !releaseJobs[job]);
if (missingJobs.length > 0) {
  throw new Error(
    `CI workflow parse is incomplete — missing ${JSON.stringify(missingJobs)}.`
  );
}

const installCiBrowsers =
  'bash bin/ci/with-ubuntu-apt.sh pnpm test:e2e:install';

const PARITY_JOBS = {
  'lint-frontend': {
    setup: [
      "bash bin/ci/with-ubuntu-apt.sh bash -c 'sudo apt-get update -qq && sudo apt-get install -y -qq --no-install-recommends gettext'",
      'pnpm install --frozen-lockfile',
    ],
    lanes: ['pnpm ci:frontend'],
  },
  i18n: { setup: ['pnpm install --frozen-lockfile'], lanes: ['pnpm ci:i18n'] },
  build: {
    setup: ['pnpm install --frozen-lockfile'],
    lanes: ['pnpm ci:build'],
  },
  test: { setup: ['pnpm install --frozen-lockfile'], lanes: ['pnpm ci:php'] },
  e2e: {
    setup: ['pnpm install --frozen-lockfile', installCiBrowsers],
    lanes: ['pnpm ci:e2e:smoke'],
  },
  package: {
    setup: ['pnpm install --frozen-lockfile'],
    lanes: ['pnpm ci:package'],
  },
  'artifact-acceptance': {
    setup: ['pnpm install --frozen-lockfile', installCiBrowsers],
    lanes: ['pnpm ci:artifact'],
  },
  'wp-floor': {
    setup: ['pnpm install --frozen-lockfile', installCiBrowsers],
    lanes: ['pnpm ci:floor'],
  },
  visual: {
    setup: ['pnpm install --frozen-lockfile', installCiBrowsers],
    lanes: ['pnpm ci:visual', 'pnpm ci:visual'],
  },
};

const workflowLanes = new Set();

for (const [jobName, { setup, lanes }] of Object.entries(PARITY_JOBS)) {
  const jobBody = releaseJobs[jobName];
  if (!jobBody) {
    throw new Error(`Required CI workflow is missing the ${jobName} job.`);
  }

  const expected = [...setup, ...lanes];
  const actual = runCommands(jobBody);

  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Job "${jobName}" must run exactly the canonical lanes.\n` +
        `  expected: ${JSON.stringify(expected)}\n` +
        `  actual:   ${JSON.stringify(actual)}`
    );
  }

  for (const lane of lanes) {
    workflowLanes.add(lane);
  }
}

const verifyLanes = new Set(
  [...verifyScript.matchAll(/^pnpm (ci:[a-z0-9:]+)$/gmu)]
    .map(match => `pnpm ${match[1]}`)
    .filter(
      lane => !['pnpm ci:doctor', 'pnpm ci:browser:install'].includes(lane)
    )
);

const missingLocally = [...workflowLanes].filter(
  lane => !verifyLanes.has(lane)
);
const missingInCi = [...verifyLanes].filter(lane => !workflowLanes.has(lane));

if (missingLocally.length > 0 || missingInCi.length > 0) {
  throw new Error(
    'bin/ci/verify.sh and the CI workflow must run the same lanes.\n' +
      `  in Actions but not in verify.sh: ${JSON.stringify(missingLocally)}\n` +
      `  in verify.sh but not in Actions: ${JSON.stringify(missingInCi)}`
  );
}

for (const lane of workflowLanes) {
  const scriptName = lane.replace(/^pnpm /u, '');
  if (!packageJson.scripts[scriptName]) {
    throw new Error(
      `Workflow invokes "${lane}" but package.json has no such script.`
    );
  }
}

const fastLanes = new Set(
  [...verifyFastScript.matchAll(/^pnpm (ci:[a-z0-9:]+)$/gmu)]
    .map(match => `pnpm ${match[1]}`)
    .filter(lane => lane !== 'pnpm ci:doctor')
);

const fastNotInCi = [...fastLanes].filter(lane => !workflowLanes.has(lane));

check(fastLanes.size > 0, 'bin/ci/verify-fast.sh runs no ci:* lanes.');

check(
  fastNotInCi.length === 0,
  'bin/ci/verify-fast.sh runs lanes Actions does not: ' +
    `${JSON.stringify(fastNotInCi)}.`
);

check(
  packageJson.scripts['qa:fast'] === 'bash bin/ci/node.sh qa:fast:pinned',
  'The qa:fast script must route through bin/ci/node.sh.'
);

check(
  packageJson.scripts['qa:fast:pinned'] === 'bash bin/ci/verify-fast.sh',
  'The qa:fast:pinned script must run the fast local gate.'
);

check(
  prePushHook.includes('pnpm run qa:fast'),
  '.husky/pre-push must run `pnpm run qa:fast`.'
);

const policySurface = `${prPolicyWorkflow}\n${prPolicyScript}\n${prPolicyGithubScript}`;
const AUTO_MERGE_GUARDS = [
  [
    "workflows: ['CI/CD Pipeline', 'CodeQL', 'Workflow Security']",
    're-evaluate after every required CI and security workflow',
  ],
  [
    'ref: ${{ github.event.pull_request.base.sha }}',
    'run write-capable pull-request jobs from the protected base SHA',
  ],
  [
    'dependabot/fetch-metadata@25dd0e34f4fe68f24cc83900b1fe3fe149efef98',
    'classify Dependabot updates from verified metadata at an immutable pin',
  ],
  [
    'repos/${repository}/pulls/${number}',
    're-verify authorship against the API rather than trusting the event payload',
  ],
  [
    "classification.risk === 'high'",
    'refuse major version bumps even if dependabot.yml is later loosened',
  ],
  [
    'verifiedBotCommits',
    'verify bot-authored commits again before a privileged operation',
  ],
  [
    'trustedDependabotMetadata',
    'authorize dependency updates from head-SHA-bound bot metadata, not labels',
  ],
  [
    'REQUIRED_CHECKS',
    'require the complete CI and security check set before auto-merge',
  ],
  [
    'pulls/${number}/update-branch',
    'update an eligible stale branch and require a fresh pipeline before merging',
  ],
  ['--squash', 'squash-merge rather than adding merge commits to main'],
  [
    'pr-policy-github.mjs sweep',
    're-decide every open PR on a schedule, because a branch update pushed with the Actions token starts no workflow_run',
  ],
  [
    'ghAutomation([',
    'make branch updates and auto-merge with the App, so GitHub starts workflows for them',
  ],
  [
    'BRANCH_UPDATERS',
    'trust update-branch merges only from the pinned Actions and App identities',
  ],
  [
    'dependabotMetadataCommit',
    "read Dependabot metadata from Dependabot's own commit once a branch update moves the head",
  ],
];

for (const [needle, purpose] of AUTO_MERGE_GUARDS) {
  check(
    policySurface.includes(needle),
    `The PR policy must ${purpose}. Missing guard: "${needle}".`
  );
}

const prPolicy = parseYaml(prPolicyWorkflow);
const sweepJob = prPolicy.jobs?.sweep;
check(
  Array.isArray(prPolicy.on?.schedule) &&
    prPolicy.on.schedule.length > 0 &&
    sweepJob?.steps?.some(step => step.with?.ref === 'main') &&
    sweepJob.steps.some(
      step => step.run === 'node bin/ci/pr-policy-github.mjs sweep'
    ),
  'pr-policy.yml must sweep open PRs on a schedule, from trusted code on main.'
);

check(
  (prPolicy.on?.push?.branches ?? []).includes('main') &&
    String(sweepJob?.if ?? '').includes("github.event_name == 'push'"),
  'pr-policy.yml must sweep open PRs after every push to main, so one merge updates the PRs it leaves behind.'
);

// Only the jobs that update branches or register auto-merge may mint the App
// token, with exactly the write access those calls need. A failed mint (runs
// Dependabot starts cannot read the secrets) must fall back, not fail the job.
const APP_TOKEN_JOBS = ['automate-after-checks', 'automate-pr', 'sweep'];
const appTokenJobs = Object.entries(prPolicy.jobs ?? {})
  .filter(([, job]) =>
    (job.steps ?? []).some(step =>
      String(step.uses ?? '').startsWith('actions/create-github-app-token@')
    )
  )
  .map(([name]) => name)
  .sort();
check(
  JSON.stringify(appTokenJobs) === JSON.stringify(APP_TOKEN_JOBS),
  `Only ${APP_TOKEN_JOBS.join(', ')} may mint the App token in pr-policy.yml, found ${JSON.stringify(appTokenJobs)}.`
);
for (const name of APP_TOKEN_JOBS) {
  const tokenStep = (prPolicy.jobs?.[name]?.steps ?? []).find(step =>
    String(step.uses ?? '').startsWith('actions/create-github-app-token@')
  );
  const permissions = Object.keys(tokenStep?.with ?? {})
    .filter(key => key.startsWith('permission-'))
    .map(key => `${key}=${tokenStep.with[key]}`)
    .sort();
  check(
    tokenStep?.['continue-on-error'] === true &&
      JSON.stringify(permissions) ===
        JSON.stringify([
          'permission-contents=write',
          'permission-pull-requests=write',
        ]),
    `${name} must mint the App token with only contents and pull-requests write, and fall back when it cannot.`
  );
}

check(
  !prPolicyWorkflow.includes('github.event.pull_request.head.sha'),
  'A write-capable pull_request_target job must never check out the PR head SHA.'
);

check(
  prPolicyWorkflow.includes(
    "github.event_name == 'pull_request' && 'PR Policy' || 'PR Policy (not applicable)'"
  ),
  'Only the real pull_request title-validation job may publish the required PR Policy context.'
);

check(
  rulesetDriftWorkflow.includes('permission-administration: read'),
  'The ruleset drift workflow must mint an App token limited to read-only Administration access.'
);

check(
  rulesetDriftWorkflow.includes(
    'GH_TOKEN: ${{ steps.audit-token.outputs.token }}'
  ),
  'The ruleset drift comparison must use the short-lived GitHub App token.'
);

check(
  !rulesetDriftWorkflow.includes('RULESET_AUDIT_TOKEN'),
  'The ruleset drift workflow must not depend on a long-lived PAT.'
);

check(
  rulesetDriftScript.includes('bypassActors(first: 1)') &&
    rulesetDriftScript.includes('redacted_actor_count'),
  'The read-only ruleset audit must fail closed when GraphQL reports any bypass actor.'
);

check(
  dependabotConfiguration.includes('allow:') &&
    !dependabotConfiguration.includes('ignore:'),
  'Dependabot scheduled majors must be limited with allow.update-types.'
);

// Scheduled majors are proposed only for the WordPress tooling that pins most
// of the development tree; every other package stays on minor and patch.
const MAJOR_VERSION_UPDATES = ['@wordpress/env', '@wordpress/scripts'];
const scheduledMajors = (parseYaml(dependabotConfiguration).updates ?? [])
  .flatMap(update =>
    (update.allow ?? []).map(rule => ({
      ...rule,
      ecosystem: update['package-ecosystem'],
    }))
  )
  .filter(rule =>
    (rule['update-types'] ?? []).includes('version-update:semver-major')
  )
  .map(rule => `${rule.ecosystem}:${rule['dependency-name']}`)
  .sort();

check(
  JSON.stringify(scheduledMajors) ===
    JSON.stringify(MAJOR_VERSION_UPDATES.map(name => `npm:${name}`)),
  `Dependabot may schedule majors only for ${MAJOR_VERSION_UPDATES.join(' and ')}, found ${JSON.stringify(scheduledMajors)}.`
);

const dependencyAudit = parseYaml(dependencyAuditWorkflow);
const dependencyAuditJob = dependencyAudit.jobs?.audit ?? {};
const dependencyAuditRuns = (dependencyAuditJob.steps ?? [])
  .map(step => step.run ?? '')
  .join('\n');

check(
  Array.isArray(dependencyAudit.on?.schedule) &&
    dependencyAudit.on.schedule.length > 0,
  'dependency-audit.yml must stay on a schedule.'
);

check(
  JSON.stringify(dependencyAudit.permissions) ===
    JSON.stringify({ contents: 'read' }) &&
    JSON.stringify(dependencyAuditJob.permissions) ===
      JSON.stringify({ contents: 'read', issues: 'write' }),
  'dependency-audit.yml may write issues only, from its audit job.'
);

check(
  dependencyAuditRuns.includes(
    'node bin/ci/dependency-audit.mjs --sync-issue'
  ) && dependencyAuditRuns.includes('bash bin/ci/install-composer.sh'),
  'dependency-audit.yml must audit with the pinned Composer and sync the tracking issue.'
);

check(
  !/\b(?:pnpm|npm|composer)\s+(?:install|ci)\b/u.test(dependencyAuditRuns),
  'dependency-audit.yml must not install dependencies: no dependency code may run with its issue-writing token.'
);

/**
 * @typedef {object} RulesetRule
 * @property {string} type
 * @property {{
 *   required_status_checks?: Array<{ context: string }>,
 *   code_scanning_tools?: Array<{ tool: string }>
 * }} [parameters]
 */

/** @type {RulesetRule[]} */
const rulesetRules = rulesetConfiguration.rules;

const requiredStatusRule = rulesetRules.find(
  rule => rule.type === 'required_status_checks'
);
for (const { context } of requiredStatusRule?.parameters
  ?.required_status_checks ?? []) {
  check(
    prPolicyScript.includes(`'${context}'`),
    `The PR policy must wait for ruleset-required check "${context}".`
  );
}

const codeScanningRule = rulesetRules.find(
  rule => rule.type === 'code_scanning'
);
check(
  codeScanningRule?.parameters?.code_scanning_tools?.some(
    tool => tool.tool === 'CodeQL'
  ),
  'The ruleset must keep native CodeQL merge protection.'
);

for (const forbidden of ['--admin', '--force']) {
  check(
    !policySurface.includes(forbidden),
    `The PR policy must never pass ${forbidden}.`
  );
}

if (
  !releaseWorkflow.includes(
    "cancel-in-progress: ${{ github.event_name == 'pull_request' }}"
  )
) {
  throw new Error('Default-branch runs must not be cancellable mid-publish.');
}

for (const [jobName, jobBody] of Object.entries(releaseJobs)) {
  const jobText = JSON.stringify(jobBody);
  if (!jobText.includes('actions/checkout@')) {
    continue;
  }

  if (!jobText.includes('persist-credentials')) {
    throw new Error(
      `Job "${jobName}" must check out with persist-credentials: false.`
    );
  }

  const checkoutStep = jobBody.steps.find((/** @type {any} */ step) =>
    step?.uses?.startsWith('actions/checkout@')
  );
  if (checkoutStep?.with?.['persist-credentials'] !== false) {
    throw new Error(
      `Job "${jobName}" must check out with persist-credentials: false.`
    );
  }
}

check(
  packageLane.includes('bin/release/package.sh'),
  'bin/ci/package.sh must build the ZIP via bin/release/package.sh.'
);

check(
  packageLane.includes('bin/release/verify-package.sh'),
  'bin/ci/package.sh must verify the ZIP it just built.'
);

for (const array of ['AA_PACKAGE_INCLUDE', 'AA_PACKAGE_REQUIRED']) {
  check(releaseLib.includes(array), `bin/release/lib.sh must define ${array}.`);
}

const phpFloor = '8.3';
const declaredPhp = /^ \* Requires PHP:\s*(\S+)$/mu.exec(pluginHeader)?.[1];
const composerPhp = composerJson.require?.php;
const composerPlatformPhp = composerJson.config?.platform?.php;
const phpstanTarget = /^\s*phpVersion:\s*(\d+)$/mu.exec(
  phpstanConfiguration
)?.[1];

const PHP_FLOOR_DECLARATIONS = [
  ['plugin header "Requires PHP"', declaredPhp, phpFloor],
  ['composer.json require.php', composerPhp, `>=${phpFloor}`],
  ['composer.json config.platform.php', composerPlatformPhp, `${phpFloor}.0`],
  ['phpstan.neon phpVersion', phpstanTarget, '80300'],
  ['bin/ci/.wp-env.json phpVersion', wpEnv.phpVersion, phpFloor],
  [
    'bin/ci/artifact/.wp-env.json phpVersion',
    artifactWpEnv.phpVersion,
    phpFloor,
  ],
];

for (const [source, actual, expected] of PHP_FLOOR_DECLARATIONS) {
  check(
    actual === expected,
    `${source} declares "${actual}" but PHP ${phpFloor} is the single floor ` +
      `(expected "${expected}").`
  );
}

const forwardVersions = flowSequence(phpForwardWorkflow, 'php');
const forwardMatrix = parseJobs(phpForwardWorkflow).php?.strategy?.matrix;

check(
  phpForwardWorkflow.includes('schedule:'),
  'php-forward-compatibility.yml must stay on a schedule.'
);

check(
  phpForwardWorkflow.includes('pnpm ci:php:forward'),
  'php-forward-compatibility.yml must invoke the canonical ci:php:forward lane.'
);

check(
  packageJson.scripts['ci:php:forward'] ===
    'pnpm ci:doctor && bash bin/ci/php-forward.sh',
  'The ci:php:forward script must run the doctor then bin/ci/php-forward.sh.'
);

check(
  phpForwardLane.includes('WP_ENV_PHP_VERSION'),
  'bin/ci/php-forward.sh must override WP_ENV_PHP_VERSION.'
);

check(
  phpForwardLane.includes('WP_ENV_CORE') &&
    phpForwardLane.includes('--no-coverage'),
  'bin/ci/php-forward.sh must allow a WordPress version and run without Xdebug coverage.'
);

check(
  phpForwardLane.includes(
    'AA_CI_WP_ENV_HOME="${REPO_ROOT}/.cache/ci/wp-env-forward"'
  ),
  'bin/ci/php-forward.sh must place its wp-env home at .cache/ci/wp-env-forward.'
);

check(
  ['8.4', '8.5'].every(version => forwardVersions.includes(version)) &&
    ['7.0', '7.1.2'].every(version =>
      forwardMatrix?.wordpress?.includes(version)
    ),
  'php-forward-compatibility.yml must cover PHP 8.4 and 8.5 on WordPress 7.0 and 7.1.'
);

check(
  forwardMatrix?.include?.some(
    entry => entry.php === '8.6' && entry.wordpress === '7.2'
  ),
  'php-forward-compatibility.yml must pair PHP 8.6 with WordPress 7.2.'
);

for (const version of [
  ...forwardVersions,
  ...(forwardMatrix?.include ?? []).map(entry => entry.php),
]) {
  check(
    isNewerThan(version, phpFloor),
    `php-forward-compatibility.yml tests PHP ${version}, which is not newer than ${phpFloor}.`
  );
}

const summaryJob = releaseJobs.summary;
const summaryNeeds = summaryJob?.needs ?? [];
const summaryCommands = runCommands(summaryJob).join('\n');
const summaryDependencies = [
  'changes',
  'verify-version-sync',
  'release-plan',
  'lint-frontend',
  'i18n',
  'build',
  'test',
  'e2e',
  'package',
  'artifact-acceptance',
  'wp-floor',
  'visual',
];

check(
  !releaseWorkflow.includes("- '!"),
  'ci.yml uses a negated glob in a paths-filter. Classify in bin/ci/classify-changes.mjs instead.'
);

check(
  !/dorny\/paths-filter/u.test(releaseWorkflow) ||
    releaseWorkflow.includes('node bin/ci/classify-changes.mjs'),
  'ci.yml must classify changed files with bin/ci/classify-changes.mjs.'
);

check(
  !releaseWorkflow.includes('ci.override.json'),
  'ci.yml must not use a wp-env override file.'
);

check(
  !releaseWorkflow.includes('pnpm exec playwright test'),
  'ci.yml must run browser tests through the canonical smoke and ZIP lanes.'
);

check(Boolean(summaryJob), 'ci.yml has no summary job.');

for (const job of summaryDependencies) {
  check(
    summaryNeeds.includes(job),
    `The summary job must list "${job}" in needs:.`
  );
}

// Package no longer waits for PHP or E2E, so the release job must name every
// lane itself. Reaching them only through package would let a release publish
// before they pass.
const releaseNeeds = releaseJobs.release?.needs ?? [];
const releaseDependencies = [
  'release-plan',
  'lint-frontend',
  'i18n',
  'build',
  'test',
  'e2e',
  'package',
  'artifact-acceptance',
  'wp-floor',
  'visual',
];
for (const job of releaseDependencies) {
  check(
    releaseNeeds.includes(job),
    `The release job must list "${job}" in needs:.`
  );
}

check(
  summaryCommands === 'node bin/ci/release-summary.mjs',
  'The summary job must delegate to bin/ci/release-summary.mjs.'
);

check(
  releaseSummaryScript.includes(
    "requireSuccess('browser checkout smoke', results.e2e)"
  ),
  'The release summary script must require the checkout browser smoke result.'
);

check(
  runCommands(releaseJobs['verify-version-sync']).includes(
    'bash bin/ci/verify-version-sync.sh "$BASE_SHA" "$SYNC_VERSION"'
  ) &&
    releaseSummaryScript.includes(
      "requireSuccess('version stamp verification', results.verifyVersionSync)"
    ),
  'Version-only runs must verify the stamp and require its successful result.'
);

const pilot = releaseJobs.visual?.steps?.find(
  step => step.env?.AB_VISUAL_PLAYWRIGHT_IMAGE
);
const expectedPlaywrightImage = `mcr.microsoft.com/playwright:v${packageJson.devDependencies['@playwright/test']}-noble@sha256:`;
const pilotImage = pilot?.env.AB_VISUAL_PLAYWRIGHT_IMAGE ?? '';
check(
  pilotImage.startsWith(expectedPlaywrightImage) &&
    /^[a-f0-9]{64}$/u.test(pilotImage.slice(expectedPlaywrightImage.length)) &&
    pilot?.if ===
      "github.event_name == 'workflow_dispatch' && inputs.visual_image_pilot && !inputs.publish",
  'The Playwright image pilot must match the installed version, use a digest, and stay opt-in on non-publishing runs.'
);

check(
  releaseSummaryScript.includes('### Required CI gate passed.'),
  'The release summary script must state its verdict.'
);

check(
  releaseSummaryScript.includes('process.exitCode = 1'),
  'The release summary script must exit non-zero on failure.'
);

check(
  packageJson.scripts['test:tools'].includes('bin/ci/release-summary.test.mjs'),
  'test:tools must exercise the release summary policy.'
);
