// Stops a key from being committed or published. Findings carry the place and the kind, never the key itself.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// Every prefix is glued together from parts, so this file does not match its own patterns.
const glue = (...parts) => parts.join('_') + '_';
const PATTERNS = [
  ...[['sk', 'live'], ['rk', 'live'], ['sk', 'test'], ['rk', 'test']].map((parts) => ({
    kind: `Stripe ${parts[1]} ${parts[0] === 'sk' ? 'secret' : 'restricted'} key`,
    re: new RegExp(`${glue(...parts)}[A-Za-z0-9]{10,}`),
  })),
  { kind: 'Stripe webhook secret', re: new RegExp(`${glue('whsec')}[A-Za-z0-9]{10,}`) },
  { kind: 'GitHub token', re: new RegExp(`${glue('ghp')}[A-Za-z0-9]{30,}`) },
  { kind: 'GitHub fine-grained token', re: new RegExp(`${glue('github', 'pat')}[A-Za-z0-9_]{20,}`) },
  { kind: 'private key', re: new RegExp(['-----BEGIN', '[A-Z0-9 ]*PRIVATE', 'KEY[A-Z ]*-----'].join(' ')) },
];

/**
 * Scan the named files. Names are reported relative to rootDir.
 * No file is left out for its name or size: whatever can be published is read as raw bytes. Dropping the zero bytes
 * makes UTF-16 and UTF-32 text (either byte order) readable, and a text file under a picture's name is read like any other.
 * A file too large to read throws, so it stops the build instead of passing unread.
 */
export function scanForSecrets(files, { rootDir = process.cwd() } = {}) {
  const found = [];
  for (const file of files) {
    const full = resolve(rootDir, file);
    let text;
    try {
      // Links are not followed: the build refuses to publish one.
      if (!lstatSync(full).isFile()) continue;
      text = readFileSync(full).toString('latin1').replaceAll('\0', '');
    } catch (err) {
      // git still lists a file that was deleted and not yet committed; anything else must not pass quietly.
      if (err.code === 'ENOENT') continue;
      throw err;
    }
    const name = relative(rootDir, full).replaceAll('\\', '/');
    text.split('\n').forEach((line, i) => {
      for (const { kind, re } of PATTERNS) {
        if (re.test(line)) found.push({ file: name, line: i + 1, kind });
      }
    });
  }
  return found;
}

function walk(dir, skip) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return entry.name === skip ? [] : walk(join(dir, entry.name), skip);
    return [join(dir, entry.name)];
  });
}

/** Scan everything under a folder: every file in every folder. */
export function scanTree(dir) {
  return scanForSecrets(walk(resolve(dir)), { rootDir: resolve(dir) });
}

/** Scan what git would commit. A folder that is not a git checkout is scanned whole. Only .git is ever left out. */
export function scanRepository(rootDir) {
  const root = resolve(rootDir);
  if (!existsSync(join(root, '.git'))) return scanForSecrets(walk(root, '.git'), { rootDir: root });
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const files = [...new Set(out.split('\0').filter(Boolean))].flatMap((name) => {
    const full = join(root, name);
    // A checkout inside this one is listed as a single folder; what is inside it is scanned too.
    return lstatSync(full, { throwIfNoEntry: false })?.isDirectory() ? walk(full, '.git') : [full];
  });
  return scanForSecrets(files, { rootDir: root });
}
