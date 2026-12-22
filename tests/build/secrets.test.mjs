import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { scanForSecrets, scanRepository, scanTree } from '../../tools/lib/secrets.mjs';
import { emptyCheckout, fakeKey, ROOT, tempDir } from './helpers.mjs';

const fakes = [
  fakeKey(),
  'rk_' + 'live_' + 'A1'.repeat(8),
  'sk_' + 'test_' + 'b'.repeat(10),
  'rk_' + 'test_' + 'c'.repeat(10),
  'whsec_' + 'd'.repeat(32),
  'ghp_' + 'e'.repeat(36),
  'github_' + 'pat_' + 'f_'.repeat(20),
  '-----BEGIN ' + 'RSA PRIVATE ' + 'KEY-----',
  '-----BEGIN ' + 'PRIVATE ' + 'KEY-----',
];

test('finds each kind of key, with file and line, without repeating it', (t) => {
  const dir = tempDir(t);
  mkdirSync(join(dir, 'sub'));
  fakes.forEach((fake, n) => {
    writeFileSync(join(dir, 'sub', 'a.js'), `// first line\nconst k = "${fake}";\n`);
    const found = scanTree(dir);
    assert.equal(found.length, 1, `missed or doubled: fake #${n}`);
    assert.equal(found[0].file, 'sub/a.js');
    assert.equal(found[0].line, 2);
    assert.ok(!JSON.stringify(found).includes(fake), 'the finding must not carry the key');
  });
});

test('short look-alikes and deleted files are left alone', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'a.txt'), 'sk_' + 'live_short\n');
  assert.deepEqual(scanTree(dir), []);
  assert.deepEqual(scanForSecrets(['gone.txt'], { rootDir: dir }), []);
});

const utf16be = (text) => Buffer.from(text, 'utf16le').swap16();
const hidden = [
  ['UTF-16 little-endian with a byte order mark', 'notes.txt', Buffer.from('\ufeff' + fakeKey() + '\r\n', 'utf16le')],
  ['UTF-16 big-endian', 'notes.txt', utf16be(fakeKey())],
  ['text under a picture name', 'k.png', fakeKey()],
  ['bytes around it', 'a.mp4', Buffer.concat([Buffer.from([255, 0, 216]), Buffer.from(fakeKey()), Buffer.from([0, 255])])],
  ['a file over 3 MB', 'big.js', 'x'.repeat(3 * 1024 * 1024) + fakeKey()],
  ['no extension', 'README', fakeKey()],
];
for (const [name, file, content] of hidden) {
  test(`found: ${name}`, (t) => {
    const dir = tempDir(t);
    writeFileSync(join(dir, file), content);
    assert.deepEqual(scanTree(dir).map((f) => [f.file, f.line]), [[file, 1]]);
  });
}

test('line numbers hold in UTF-16', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'a.txt'), utf16be('one\r\ntwo\r\n' + fakeKey()));
  assert.equal(scanTree(dir)[0].line, 3);
});

const plant = (dir, folder) => {
  mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, folder, 'k.js'), fakeKey());
};
const files = (found) => found.map((f) => f.file).sort();

test('a folder scan opens every folder', (t) => {
  const dir = tempDir(t);
  for (const folder of ['node_modules', 'dist', '.git', 'a/.hidden']) plant(dir, folder);
  assert.deepEqual(files(scanTree(dir)), ['.git/k.js', 'a/.hidden/k.js', 'dist/k.js', 'node_modules/k.js']);
});

test('without a git checkout, the repository scan leaves out only .git', (t) => {
  const dir = tempDir(t);
  for (const folder of ['node_modules', 'dist', 'sub/.git']) plant(dir, folder);
  assert.deepEqual(files(scanRepository(dir)), ['dist/k.js', 'node_modules/k.js']);
});

test('in a git checkout, the repository scan reads every listed file and any checkout inside it', (t) => {
  const dir = tempDir(t);
  emptyCheckout(dir);
  for (const folder of ['node_modules', 'dist', 'inner']) plant(dir, folder);
  emptyCheckout(join(dir, 'inner'));
  writeFileSync(join(dir, 'wide.png'), utf16be(fakeKey()));
  assert.deepEqual(files(scanRepository(dir)), ['dist/k.js', 'inner/k.js', 'node_modules/k.js', 'wide.png']);
});

test('the repository is clean, and the scanner does not flag itself', () => {
  assert.deepEqual(scanRepository(ROOT), []);
  assert.deepEqual(scanForSecrets(['tools/lib/secrets.mjs'], { rootDir: ROOT }), []);
});
