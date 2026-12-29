/** Contracts for isolated CI wp-env: plugin only, default block theme, no theme source. */

import { readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import {
  artifactWpEnv,
  betaUpdater,
  betaWorkflow,
  check,
  packageJson,
  readText,
  repositoryRoot,
  wpEnv,
} from '../lib/contract-inputs.mjs';

const stableCorePattern =
  /^https:\/\/wordpress\.org\/wordpress-\d+\.\d+\.\d+\.zip$/;

check(
  stableCorePattern.test(wpEnv.core),
  `bin/ci/.wp-env.json must pin stable WordPress (found "${wpEnv.core}").`
);

check(
  wpEnv.phpVersion === '8.3',
  `bin/ci/.wp-env.json must pin PHP 8.3 (found "${wpEnv.phpVersion}").`
);

check(
  !JSON.stringify(wpEnv).includes('woocommerce') &&
    !JSON.stringify(wpEnv).includes('aggressive-apparel'),
  'The isolated CI environment must not install WooCommerce or Aggressive Apparel.'
);

check(
  wpEnv.port === 9930 && wpEnv.testsPort === 9931,
  'The isolated CI environment must retain ports 9930 and 9931.'
);

check(
  !JSON.stringify(wpEnv).includes('lifecycleScripts'),
  'The CI parity environment must be reproducible without lifecycle hooks.'
);

for (const environment of ['development', 'tests']) {
  const mapping =
    wpEnv.env?.[environment]?.mappings?.[
      'wp-content/plugins/aggressive-blocks'
    ];
  check(
    mapping === '../..',
    `bin/ci/.wp-env.json ${environment} must map the plugin slug to ../.. (found ${JSON.stringify(mapping)}).`
  );
}

check(
  artifactWpEnv.core === wpEnv.core &&
    artifactWpEnv.phpVersion === wpEnv.phpVersion,
  'Artifact acceptance must use the release gate WordPress and PHP versions.'
);

check(
  !JSON.stringify(artifactWpEnv).includes(
    'wp-content/plugins/aggressive-blocks'
  ) &&
    artifactWpEnv.env?.development?.mappings?.['wp-content/ab-artifacts'] ===
      '../../../.cache/ci/artifact-files',
  'Artifact acceptance must install the ZIP without mapping plugin source.'
);

check(
  artifactWpEnv.port === 9940 && artifactWpEnv.testsPort === 9941,
  'Artifact acceptance must retain isolated ports 9940 and 9941.'
);

check(
  !JSON.stringify(artifactWpEnv).includes('aggressive-apparel') &&
    !JSON.stringify(artifactWpEnv).includes('woocommerce'),
  'Artifact acceptance must prove independence from Aggressive Apparel and WooCommerce.'
);

check(
  packageJson.scripts['ci:env:beta'] ===
    'bash bin/wp-env/update-beta-channel.sh' &&
    packageJson.scripts['ci:env:check'] === 'bash bin/ci/check-wp-env.sh',
  'Beta compatibility must use explicit ci:env:* commands.'
);

check(
  betaWorkflow.includes('pnpm ci:env:reset') &&
    !betaWorkflow.includes('pnpm env:start'),
  'The beta workflow must never call local Studio lifecycle commands.'
);

const betaUpdate = betaWorkflow.indexOf('pnpm ci:env:beta');
const betaActivation = betaWorkflow.indexOf(
  'bash bin/ci/wp-env.sh run cli wp plugin activate aggressive-blocks'
);
const betaHealthCheck = betaWorkflow.indexOf('pnpm ci:env:check');
check(
  betaUpdate !== -1 &&
    betaUpdate < betaActivation &&
    betaActivation < betaHealthCheck,
  'The beta workflow must activate the mapped plugin after the core update and before the health check.'
);

check(
  betaUpdater.includes('/../ci/wp-env.sh') &&
    betaUpdater.includes('files_before') &&
    betaUpdater.includes('files_after'),
  'The beta updater must use the isolated CI wrapper and verify wp-content restore.'
);

// wp-env must use the named export when it loads simple-git 4 or later.
const wpEnvLib = 'node_modules/@wordpress/env/lib';
// pnpm links a package's dependencies beside its real directory, not its link.
const simpleGit = createRequire(
  path.join(realpathSync(path.join(repositoryRoot, wpEnvLib)), 'index.js')
)('simple-git');
const callsDefaultExport =
  /(?:const|let|var)\s+\w+\s*=\s*require\(\s*['"]simple-git['"]\s*\)/u;
for (const file of readdirSync(path.join(repositoryRoot, wpEnvLib), {
  recursive: true,
})) {
  if (!file.endsWith('.js')) continue;
  check(
    typeof simpleGit === 'function' ||
      !callsDefaultExport.test(readText(path.join(wpEnvLib, file))),
    `@wordpress/env ${file} calls the simple-git default export, which simple-git 4 removed: use the named simpleGit export.`
  );
}
