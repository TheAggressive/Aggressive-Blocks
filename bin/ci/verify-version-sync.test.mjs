import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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

const repo = fileURLToPath(new URL('../../', import.meta.url));
const verifier = path.join(repo, 'bin/ci/verify-version-sync.sh');
const sync = path.join(repo, 'bin/release/sync-version.sh');
const newVersion = '12.34.56';

// Git hooks export repository paths that override cwd, even for git init.
// Keep the fixture's commits and the verifier inside its temporary repo.
const fixtureEnv = { ...process.env };
const gitVariables = execFileSync('git', ['rev-parse', '--local-env-vars'], {
  encoding: 'utf8',
})
  .trim()
  .split('\n');
for (const name of gitVariables) {
  // runScript overlays these values on process.env. Node omits undefined keys.
  fixtureEnv[name] = undefined;
}

after(cleanup);

function checkStamp({ addChange, publishedVersion = newVersion } = {}) {
  const root = workspace('ab-sync-verify');
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: root,
      env: fixtureEnv,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  fs.mkdirSync(path.join(root, 'bin/release'), { recursive: true });
  for (const file of [
    'aggressive-blocks.php',
    'readme.txt',
    'bin/release/lib.sh',
    'bin/release/sync-version.sh',
  ]) {
    fs.copyFileSync(path.join(repo, file), path.join(root, file));
  }
  git('init', '-q');
  const commit = message =>
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.test',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      message
    );
  git('add', '.');
  commit('base');
  const base = git('rev-parse', 'HEAD');

  const stamped = runScript(sync, {
    args: [newVersion],
    env: { AA_SYNC_ROOT: root },
  });
  assert.equal(stamped.status, 0, stamped.output);
  addChange?.(root);
  git('add', '.');
  commit('sync');

  const stubs = workspace('ab-sync-verify-bin');
  const release = {
    tagName: `v${publishedVersion}`,
    isDraft: false,
    isPrerelease: false,
    assets: ['.zip', '.zip.sha256'].map(suffix => ({
      name: `aggressive-blocks-${publishedVersion}${suffix}`,
    })),
  };
  stubCommand(stubs, 'gh', `printf '%s\\n' '${JSON.stringify(release)}'`);
  return runScript(verifier, {
    args: [base, newVersion],
    cwd: root,
    env: { ...fixtureEnv, GITHUB_REPOSITORY: 'test/plugin' },
    path: `${stubs}:${process.env.PATH}`,
  });
}

test('accepts the exact stamp for the latest stable release and ZIP', () => {
  const result = checkStamp();
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Verified the exact version stamp/u);
});

test('rejects a change in the header file beyond the version stamp', () => {
  const result = checkStamp({
    addChange: root =>
      fs.appendFileSync(
        path.join(root, 'aggressive-blocks.php'),
        '// Extra change\n'
      ),
  });
  assert.equal(result.status, 1);
  assert.match(result.output, /differs from the canonical stamp/u);
});

test('rejects extra changed files or a version that has not shipped', () => {
  const extraFile = checkStamp({
    addChange: root =>
      fs.writeFileSync(path.join(root, 'extra.php'), '<?php // Extra file'),
  });
  assert.equal(extraFile.status, 1);
  assert.match(extraFile.output, /changed files outside/u);

  const wrongRelease = checkStamp({ publishedVersion: '3.0.0' });
  assert.equal(wrongRelease.status, 1);
  assert.match(wrongRelease.output, /latest published release/u);
});
