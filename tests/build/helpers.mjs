import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
export const SITE = join(ROOT, 'site');
export const realCatalog = () => JSON.parse(readFileSync(join(ROOT, 'catalog', 'products.json'), 'utf8'));
export const realHome = () => readFileSync(join(SITE, 'index.html'), 'utf8');

/** A new temp folder, removed when the test ends. Only ever removes the folder it made itself. */
export function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'glowa-build-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A small copy of the project that a test may damage. */
export function fixture(t) {
  const root = tempDir(t);
  mkdirSync(join(root, 'catalog'));
  cpSync(SITE, join(root, 'site'), { recursive: true }); // site/ has folders too (site/sahne)
  writeFileSync(join(root, 'catalog', 'products.json'), JSON.stringify(realCatalog()));
  return root;
}

/** Makes dir a git checkout by writing files, so no git command has to change anything. Enough for "git ls-files". */
export function emptyCheckout(dir) {
  mkdirSync(join(dir, '.git', 'objects'), { recursive: true });
  mkdirSync(join(dir, '.git', 'refs'));
  writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
}

export const stubPages = ({ distDir }) => {
  mkdirSync(join(distDir, 'shop', 'test-lamp'), { recursive: true });
  writeFileSync(join(distDir, 'shop', 'test-lamp', 'index.html'), '<!DOCTYPE html><title>glowa</title>');
  return ['shop/test-lamp/index.html'];
};
export const stubHeaders = ({ distDir }) => writeFileSync(join(distDir, '_headers'), '/*\n  X-Test: 1\n');

export const fakeKey = () => 'sk_' + 'live_' + 'x'.repeat(24);
