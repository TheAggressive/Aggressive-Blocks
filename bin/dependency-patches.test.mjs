import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { cleanup, workspace } from './lib/script-harness.mjs';

// pnpm's transitive dependency links, rather than an unpatched registry copy.
const require = createRequire(
  new URL('../node_modules/.pnpm/node_modules/', import.meta.url)
);
const braces = require('braces');
const { sprintf } = require('sprintf-js');
const { optimize } = require('svgo');
const requireWpScripts = createRequire(
  fs.realpathSync(
    new URL('../node_modules/@wordpress/scripts/package.json', import.meta.url)
  )
);
const packlist = requireWpScripts('npm-packlist');

after(cleanup);

test('braces bounds brace and parenthesis nesting before recursive traversal', () => {
  for (const [open, close] of [
    ['{', '}'],
    ['(', ')'],
  ]) {
    const pattern = open.repeat(4000) + 'a,b' + close.repeat(4000);
    for (const operation of [
      braces.parse,
      braces.compile,
      braces.expand,
      braces.stringify,
    ]) {
      assert.throws(() => operation(pattern), /braces nesting exceeds limit/u);
    }
  }
  assert.equal(
    braces.compile('src/{blocks,utils}/**/*.{ts,tsx}'),
    'src/(blocks|utils)/**/*.(ts|tsx)'
  );
  assert.deepEqual(braces.expand('file-{1..3}.ts'), [
    'file-1.ts',
    'file-2.ts',
    'file-3.ts',
  ]);
});

test('braces also guards caller-supplied ASTs', () => {
  let ast = { type: 'text', value: 'x' };
  for (let i = 0; i < 200; i++) ast = { type: 'root', nodes: [ast] };
  for (const operation of [braces.compile, braces.expand, braces.stringify]) {
    assert.throws(() => operation(ast), /braces nesting exceeds limit/u);
  }
});

test('sprintf bounds width and precision before formatting', () => {
  for (const format of [
    '%10001s',
    '%.101f',
    '%999999999999999999999s',
    '%.999999999999999999999s',
  ]) {
    assert.throws(
      () => sprintf(format, 1),
      /width or precision exceeds limit/u
    );
  }
  assert.equal(sprintf('%04d %s %.2f', 12, 'ok', 1.25), '0012 ok 1.25');
  assert.equal(sprintf('%(name)s', { name: 'named' }), 'named');
});

test('npm-packlist expands and excludes files with both walkers', async () => {
  const root = workspace('ab-packlist');
  fs.mkdirSync(path.join(root, 'lib'));
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'packlist-fixture',
      version: '1.0.0',
      files: ['lib/**/*.{js,cjs}', '!lib/internal.js', '.metadata'],
    })
  );
  for (const filename of [
    'README.md',
    'lib/index.js',
    'lib/helper.cjs',
    'lib/internal.js',
    'lib/notes.txt',
    '.metadata',
  ]) {
    fs.writeFileSync(path.join(root, filename), '');
  }

  const expected = [
    '.metadata',
    'README.md',
    'lib/helper.cjs',
    'lib/index.js',
    'package.json',
  ];
  assert.deepEqual(packlist.sync({ path: root }).sort(), expected);
  assert.deepEqual((await packlist({ path: root })).sort(), expected);
});

test('css-select can traverse elements with the domutils default adapter', () => {
  const requireCssSelect = createRequire(require.resolve('css-select'));
  const { Element } = requireCssSelect('domhandler');
  const { selectOne } = require('css-select');
  const child = new Element('span', { class: 'label' });
  const parent = new Element('div', {}, [child]);
  child.parent = parent;

  assert.equal(selectOne('div > span.label', [parent]), child);
});

test('SVGO inlines SVG CSS through the updated selector parser', () => {
  const source =
    '<svg xmlns="http://www.w3.org/2000/svg"><style>g>.accent[data-state="active"]{fill:blue}</style>' +
    '<g><path class="accent" data-state="active" d="M0 0h1"/></g></svg>';
  const { data } = optimize(source, { plugins: ['inlineStyles'] });
  assert.equal(
    data,
    '<svg xmlns="http://www.w3.org/2000/svg"><g><path data-state="active" d="M0 0h1" style="fill:blue"/></g></svg>'
  );
});
