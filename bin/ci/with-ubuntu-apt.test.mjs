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

const script = fileURLToPath(new URL('./with-ubuntu-apt.sh', import.meta.url));
const ubuntuSources = '/etc/apt/sources.list.d/ubuntu.sources';

after(cleanup);

test('leaves APT alone outside GitHub-hosted runners', () => {
  const root = workspace('ab-apt-local');
  stubCommand(root, 'sudo', 'exit 98');

  const result = runScript(script, {
    args: ['printf', '%s', 'local command ran'],
    env: { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'self-hosted' },
    path: `${root}:${process.env.PATH}`,
  });

  assert.deepEqual(result, { status: 0, output: 'local command ran' });
});

test('uses signed Ubuntu sources and removes the override after a failed command', () => {
  const root = workspace('ab-apt-hosted');
  const config = path.join(root, 'apt-config');
  stubCommand(
    root,
    'sudo',
    [
      'cmd=$1; shift',
      'case "$cmd" in',
      '  test) [[ "$1" == -r && "$2" == "$REVIEW_UBUNTU_SOURCES" ]] ;;',
      '  mktemp) touch "$REVIEW_APT_CONFIG"; printf "%s\\n" "$REVIEW_APT_CONFIG" ;;',
      '  tee) [[ "$1" == "$REVIEW_APT_CONFIG" ]] && command tee "$@" ;;',
      '  rm) [[ "$*" == "-f -- $REVIEW_APT_CONFIG" ]] && command rm "$@" ;;',
      '  *) exit 99 ;;',
      'esac',
    ].join('\n')
  );
  stubCommand(root, 'install-browser', 'cat "$REVIEW_APT_CONFIG"; exit 23');

  const result = runScript(script, {
    args: ['install-browser'],
    env: {
      GITHUB_ACTIONS: 'true',
      RUNNER_ENVIRONMENT: 'github-hosted',
      REVIEW_APT_CONFIG: config,
      REVIEW_UBUNTU_SOURCES: ubuntuSources,
    },
    path: `${root}:${process.env.PATH}`,
  });

  assert.equal(result.status, 23);
  assert.equal(
    result.output,
    `Dir::Etc::sourcelist "${ubuntuSources}";\nDir::Etc::sourceparts "-";\n`
  );
  assert.equal(fs.existsSync(config), false);
});
