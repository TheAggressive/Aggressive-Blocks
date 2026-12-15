import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  cleanup,
  runScript,
  stubCommand,
  workspace,
} from '../lib/script-harness.mjs';

const waitForRelease = fileURLToPath(
  new URL('./wait-for-release.sh', import.meta.url)
);
const wpEnvStart = fileURLToPath(
  new URL('./lib/wp-env-start.sh', import.meta.url)
);

after(cleanup);

function retryCommand(error) {
  const root = workspace('ab-wp-env-retry');
  const partial = path.join(root, 'WordPress-PHPUnit');
  fs.mkdirSync(partial);
  const healthy = path.join(root, 'tests-WordPress-PHPUnit', '.git');
  fs.mkdirSync(healthy, { recursive: true });
  fs.writeFileSync(path.join(healthy, 'HEAD'), 'ref: refs/heads/trunk\n');
  const testScript = path.join(root, 'test.sh');
  fs.writeFileSync(
    testScript,
    [
      'set -euo pipefail',
      'source "$START_HELPER"',
      'start() {',
      '  if [[ ! -e "$TEST_ROOT/first" ]]; then',
      '    touch "$TEST_ROOT/first"',
      '    printf "%s\\n" "$START_ERROR" >&2',
      '    return 23',
      '  fi',
      '  echo "wp-env ready"',
      '}',
      'retry_wp_env_start "$TEST_ROOT" start',
    ].join('\n')
  );
  stubCommand(root, 'sleep', ':');
  const result = runScript(testScript, {
    env: {
      START_HELPER: wpEnvStart,
      TEST_ROOT: root,
      START_ERROR: error,
      TMPDIR: root,
    },
    path: `${root}:${process.env.PATH}`,
  });
  assert.equal(fs.existsSync(healthy), true);
  return { ...result, partialMoved: !fs.existsSync(partial) };
}

test('retries the WordPress test repository HTTP failure and moves only the partial clone', () => {
  const result = retryCommand(
    "fatal: unable to access 'https://github.com/WordPress/wordpress-develop.git/': The requested URL returned error: 403"
  );
  assert.equal(result.status, 0, result.output);
  assert.equal(result.partialMoved, true);
  assert.match(result.output, /wp-env ready/u);
});

test('leaves non-network setup failures visible without retrying', () => {
  const result = retryCommand(
    'Docker failed to start the WordPress container.'
  );
  assert.equal(result.status, 23);
  assert.equal(result.partialMoved, false);
  assert.doesNotMatch(result.output, /Retrying/u);
});

function checkRelease(checksum) {
  const root = workspace('ab-public-release');
  const release = [
    {
      tag_name: 'v3.0.0',
      draft: false,
      prerelease: false,
      assets: ['.zip', '.zip.sha256'].map(suffix => ({
        name: `aggressive-blocks-3.0.0${suffix}`,
        state: 'uploaded',
      })),
    },
  ];
  stubCommand(root, 'sleep', ':');
  stubCommand(
    root,
    'curl',
    [
      'case "${!#}" in',
      '  *per_page=20)',
      '    if [[ ! -e "$TEST_ROOT/first" ]]; then touch "$TEST_ROOT/first"; echo "[]"; exit; fi',
      `    printf '%s\\n' '${JSON.stringify(release)}' ;;`,
      '  *.sha256) printf "%s\\n" "$CHECKSUM" ;;',
      '  */readme.txt) printf "Requires at least: 7.0\\nRequires PHP: 8.3\\n" ;;',
      '  *) exit 99 ;;',
      'esac',
    ].join('\n')
  );
  return runScript(waitForRelease, {
    args: ['3.0.0'],
    env: { TEST_ROOT: root, CHECKSUM: checksum },
    path: `${root}:${process.env.PATH}`,
  });
}

test('waits for public metadata and a valid checksum before testing updates', () => {
  const result = checkRelease(`${'a'.repeat(64)}  aggressive-blocks-3.0.0.zip`);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Waiting for public v3.0.0 metadata/u);
  assert.match(result.output, /checksum are available/u);
});

test('fails after a bounded wait if the checksum is invalid', () => {
  const result = checkRelease('an invalid checksum');
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /did not become available/u);
  assert.equal([...result.output.matchAll(/Waiting for public/gu)].length, 3);
});
