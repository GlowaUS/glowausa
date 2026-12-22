// Every folder that build() is asked to write or delete here was made by this test inside the system temp folder.
// Real folders (home, drive, the project) are only ever given to safeOutDir(), which looks and never deletes.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { test } from 'node:test';
import { build } from '../../tools/build.mjs';
import { safeOutDir } from '../../tools/lib/outdir.mjs';
import { robotsTxt, sitemapXml } from '../../tools/lib/sitemap.mjs';
import { emptyCheckout, fakeKey, fixture, ROOT, stubHeaders, stubPages, tempDir } from './helpers.mjs';

const run = async (options) => {
  const lines = [];
  const result = await build({ generatePages: stubPages, writeHeaders: stubHeaders, log: (l) => lines.push(l), ...options });
  return { ...result, output: lines.join('\n') };
};

test('full build of the real project into a temp folder', async (t) => {
  const outDir = join(tempDir(t), 'out');
  const result = await run({ rootDir: ROOT, outDir });
  assert.ok(result.ok, result.output);
  for (const name of ['index.html', 'lamp.jpg', 'music.mp3', '_headers', 'sitemap.xml', 'robots.txt', 'shop/test-lamp/index.html']) {
    assert.ok(existsSync(join(outDir, name)), `missing ${name}`);
  }
  assert.ok(!existsSync(join(outDir, 'CNAME')));
  assert.ok(!existsSync(join(outDir, '.nojekyll')));
  const sitemap = readFileSync(join(outDir, 'sitemap.xml'), 'utf8');
  assert.deepEqual([...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]), ['https://glowausa.com/', 'https://glowausa.com/shop/test-lamp/']);
  assert.match(readFileSync(join(outDir, 'robots.txt'), 'utf8'), /Sitemap: https:\/\/glowausa\.com\/sitemap\.xml/);
});

test('check only writes nothing', async (t) => {
  const root = fixture(t);
  const result = await run({ rootDir: root, checkOnly: true });
  assert.ok(result.ok, result.output);
  assert.ok(!existsSync(join(root, 'dist')));
});

test('a failed check removes an old dist and prints numbered problems', async (t) => {
  const root = fixture(t);
  mkdirSync(join(root, 'dist'));
  writeFileSync(join(root, 'dist', 'stale.txt'), 'old');
  writeFileSync(join(root, 'site', 'index.html'), '<title>x</title>');
  const result = await run({ rootDir: root });
  assert.equal(result.ok, false);
  assert.match(result.output, /^1\. /m);
  assert.ok(result.problems.length > 1);
  assert.ok(!existsSync(join(root, 'dist')));
});

const failingSteps = [
  ['the page generator throws', { generatePages: () => { throw new Error('boom'); } }, /boom/],
  ['the page generator names a file it did not write', { generatePages: () => ['shop/x/index.html'] }, /not a file it wrote/],
  ['no security headers are written', { writeHeaders: () => {} }, /_headers/],
  ['a generated file holds a key', { generatePages: ({ distDir }) => { writeFileSync(join(distDir, 'k.js'), fakeKey()); return ['k.js']; } }, /secret in dist\/k\.js line 1/],
];
for (const [name, steps, expected] of failingSteps) {
  test(`no dist is left when ${name}`, async (t) => {
    const root = fixture(t);
    const result = await run({ rootDir: root, ...steps });
    assert.equal(result.ok, false);
    assert.match(result.output, expected);
    assert.ok(!result.output.includes(fakeKey()));
    assert.ok(!existsSync(join(root, 'dist')));
  });
}

test('a key or a local secret file in site/ stops the build', async (t) => {
  const root = fixture(t);
  writeFileSync(join(root, 'site', 'notes.txt'), fakeKey());
  const withKey = await run({ rootDir: root });
  assert.match(withKey.output, /secret in site\/notes\.txt line 1/);
  writeFileSync(join(root, 'site', 'notes.txt'), 'fine');
  writeFileSync(join(root, 'site', '.dev.vars'), 'A=1');
  const withVars = await run({ rootDir: root });
  assert.match(withVars.output, /\.dev\.vars in site\/ would be published/);
  assert.ok(!existsSync(join(root, 'dist')));
});

const inSite = (root, file, content) => {
  mkdirSync(dirname(join(root, 'site', file)), { recursive: true });
  writeFileSync(join(root, 'site', file), content);
};

// The secret scan must stop each of these by itself, before anything is copied.
const hiddenKeys = [
  ['in a UTF-16 text file', 'notes.txt', Buffer.from('\ufeff' + fakeKey(), 'utf16le')],
  ['in a UTF-16 file of a published kind', 'app.js', Buffer.from('\ufeff' + fakeKey(), 'utf16le')],
  ['in site/node_modules', 'node_modules/k.js', fakeKey()],
  ['in site/dist', 'dist/k.js', fakeKey()],
  ['in a text file named like a picture', 'k.png', fakeKey()],
  ['in a file over 3 MB', 'big.js', ' '.repeat(3 * 1024 * 1024) + fakeKey()],
  ['in a kind of file that is not published', 'notes.md', fakeKey()],
  ['in a dot-file', '.notes', fakeKey()],
  ['in a nested folder', 'media/deep/a.js', fakeKey()],
];
for (const [name, file, content] of hiddenKeys) {
  test(`a key ${name} stops the build and the check`, async (t) => {
    const root = fixture(t);
    // Like the real project: git ignores these folders, so only the scan of site/ itself can see into them.
    emptyCheckout(root);
    writeFileSync(join(root, '.gitignore'), 'node_modules/\ndist/\n');
    inSite(root, file, content);
    for (const checkOnly of [true, false]) {
      const result = await run({ rootDir: root, checkOnly });
      assert.equal(result.ok, false);
      assert.ok(result.problems.some((p) => p.startsWith(`secret in site/${file} line 1:`)), result.output);
      assert.ok(!result.output.includes(fakeKey()));
      assert.ok(!existsSync(join(root, 'dist')));
    }
  });
}

// [file without any key, what the message must name]
const unpublishable = [
  ['notes.txt', 'site/notes.txt is not a kind of file'],
  ['README', 'site/README is not a kind of file'],
  ['media/clip.mov', 'site/media/clip.mov is not a kind of file'],
  ['.htaccess', 'site/.htaccess: names starting with a dot'],
  ['media/.nojekyll', 'site/media/.nojekyll: names starting with a dot'],
  ['.well-known/a.html', 'site/.well-known: names starting with a dot'],
  ['media/.cache/a.js', 'site/media/.cache: names starting with a dot'],
  ['node_modules/a.js', 'site/node_modules/ is not part of a site'],
  ['media/dist/a.js', 'site/media/dist/ is not part of a site'],
  ['media/.env', '.env in site/media/ would be published'],
];
for (const [file, expected] of unpublishable) {
  test(`site/${file} is not published: the build stops`, async (t) => {
    const root = fixture(t);
    inSite(root, file, 'harmless');
    const result = await run({ rootDir: root });
    assert.equal(result.ok, false);
    assert.ok(result.output.includes(expected), result.output);
    assert.ok(!existsSync(join(root, 'dist')));
  });
}

test('a clean tree with nested folders and every published kind still builds', async (t) => {
  const root = fixture(t);
  const added = ['a.css', 'a.jpeg', 'a.woff2', 'media/deep/A.JS', 'media/deep/b.HTML'];
  for (const file of added) inSite(root, file, 'harmless');
  const result = await run({ rootDir: root });
  assert.ok(result.ok, result.output);
  for (const file of added) assert.ok(existsSync(join(root, 'dist', file)), `missing ${file}`);
});

test('a key the generator hides in dist/ is found whatever the file is', async (t) => {
  const root = fixture(t);
  const generatePages = ({ distDir }) => {
    mkdirSync(join(distDir, 'node_modules'));
    writeFileSync(join(distDir, 'node_modules', 'k.png'), Buffer.from(fakeKey(), 'utf16le').swap16());
    return [];
  };
  const result = await run({ rootDir: root, generatePages });
  assert.equal(result.ok, false);
  assert.match(result.output, /secret in dist\/node_modules\/k\.png line 1/);
  assert.ok(!existsSync(join(root, 'dist')));
});

test('build() refuses a dangerous output folder and leaves it untouched', async (t) => {
  const root = fixture(t);
  const bystander = tempDir(t);
  writeFileSync(join(bystander, 'keep.txt'), 'not a build');
  for (const outDir of [root, join(root, 'site'), join(root, 'catalog'), bystander]) {
    const result = await run({ rootDir: root, outDir });
    assert.equal(result.ok, false, `accepted ${outDir}`);
    assert.match(result.output, /refusing/);
  }
  assert.ok(existsSync(join(root, 'site', 'index.html')));
  assert.ok(existsSync(join(root, 'catalog', 'products.json')));
  assert.ok(existsSync(join(bystander, 'keep.txt')));
});

test('which output folders are allowed (looks only, deletes nothing)', (t) => {
  assert.equal(safeOutDir(ROOT, join(ROOT, 'dist')), true);
  assert.equal(safeOutDir(ROOT, join(tempDir(t), 'out')), true);
  const refused = [ROOT, join(ROOT, 'site'), join(ROOT, 'other'), join(ROOT, 'sub', 'dist'), dirname(ROOT), tmpdir(), homedir(), join(homedir(), 'dist'), parse(ROOT).root];
  for (const outDir of refused) assert.equal(safeOutDir(ROOT, outDir), false, `allowed ${outDir}`);
});

test('sitemap and robots text', () => {
  assert.match(sitemapXml('https://a.test', ['/', '/x&y/']), /<loc>https:\/\/a\.test\/x&amp;y\/<\/loc>/);
  assert.equal(robotsTxt('https://a.test'), 'User-agent: *\nAllow: /\nSitemap: https://a.test/sitemap.xml\n');
});
