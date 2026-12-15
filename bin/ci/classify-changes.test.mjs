/**
 * The classifier decides which lanes may be skipped, so every case it can get
 * wrong is a case where CI reports success without checking something. The
 * previous implementation — negated globs under a quantifier that ignores
 * negation — was wrong for the whole life of the workflow and had no test.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { classifyChanges, versionSyncCandidate } from './classify-changes.mjs';

describe('classifyChanges', () => {
  it('treats a translations-only diff as not code', () => {
    const result = classifyChanges([
      'languages/aggressive-blocks-de_DE.po',
      'languages/aggressive-blocks.pot',
    ]);

    assert.deepEqual(result, { code: false, docsOnly: false });
  });

  it('treats a Markdown-only diff as documentation', () => {
    const result = classifyChanges(['README.md', 'docs/release-runbook.md']);

    assert.deepEqual(result, { code: true, docsOnly: true });
  });

  it('does not call a mixed diff documentation', () => {
    const result = classifyChanges([
      'README.md',
      'includes/class-bootstrap.php',
    ]);

    assert.deepEqual(result, { code: true, docsOnly: false });
  });

  it('does not call a Markdown plus translations diff documentation', () => {
    // Markdown sits outside languages/, so this is a mixed diff and every lane
    // runs. Conservative by design: the catalogs still need the i18n lane, and
    // narrowing this further would trade a rare saving for a real risk.
    const result = classifyChanges([
      'README.md',
      'languages/aggressive-blocks-fr_FR.po',
    ]);

    assert.deepEqual(result, { code: true, docsOnly: false });
  });

  it('claims nothing for an empty diff', () => {
    // "Nothing changed" must never read as "documentation only" and skip lanes.
    assert.deepEqual(classifyChanges([]), { code: false, docsOnly: false });
  });

  it('ignores empty entries from a trailing separator', () => {
    assert.deepEqual(classifyChanges(['', 'CLAUDE.md', '']), {
      code: true,
      docsOnly: true,
    });
  });

  it('matches Markdown case-insensitively', () => {
    assert.deepEqual(classifyChanges(['README.MD']), {
      code: true,
      docsOnly: true,
    });
  });

  it('counts an unfamiliar file type as code', () => {
    // A new extension nobody taught this function about must run the pipeline,
    // not silently skip it.
    assert.deepEqual(classifyChanges(['some.newthing']), {
      code: true,
      docsOnly: false,
    });
  });

  it('does not mistake a markdown-like name for markdown', () => {
    assert.deepEqual(classifyChanges(['src/mdx.ts', 'notes.md.php']), {
      code: true,
      docsOnly: false,
    });
  });

  it('treats a nested language directory as translations', () => {
    assert.deepEqual(classifyChanges(['languages/sub/x.po']), {
      code: false,
      docsOnly: false,
    });
  });
});

describe('versionSyncCandidate', () => {
  const sync = {
    event: 'pull_request',
    ref: 'refs/pull/110/merge',
    headRef: 'chore/version-sync',
    author: 'aggressive-ci[bot]',
    title: 'chore(release): sync the plugin version to 3.0.0',
    files: ['aggressive-blocks.php', 'readme.txt'],
  };

  it('routes the release bot pull request to the exact version check', () => {
    assert.equal(versionSyncCandidate(sync), '3.0.0');
    assert.equal(versionSyncCandidate({ ...sync, author: 'someone' }), '');
    assert.equal(versionSyncCandidate({ ...sync, headRef: 'other' }), '');
  });

  it('recognizes the squash merge on main without pull request identity', () => {
    const push = {
      ...sync,
      event: 'push',
      ref: 'refs/heads/main',
      headRef: '',
      author: '',
      title: sync.title + ' (#110)' + '\n\nCo-authored-by: GitHub',
    };
    assert.equal(versionSyncCandidate(push), '3.0.0');
    assert.equal(versionSyncCandidate({ ...push, ref: 'refs/heads/next' }), '');
    assert.equal(
      versionSyncCandidate({ ...push, event: 'workflow_dispatch' }),
      ''
    );
  });

  it('keeps non-version and mixed changes on the regular pipeline', () => {
    assert.equal(
      versionSyncCandidate({ ...sync, title: 'fix: edit the plugin' }),
      ''
    );
    assert.equal(versionSyncCandidate({ ...sync, files: [] }), '');
    assert.equal(
      versionSyncCandidate({ ...sync, files: [...sync.files, 'src/block.ts'] }),
      ''
    );
  });
});
