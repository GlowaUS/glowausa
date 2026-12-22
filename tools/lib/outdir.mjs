// The build empties its output folder, so which folder that may be is decided here and nowhere else.
// This file only looks at paths. It never changes anything, so it can be tested against any path at all.

import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

/** Real location of a path: links in the parent folders are followed, the last name is kept as given. */
function realLocation(path) {
  let head = dirname(path);
  const tail = [basename(path)];
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  return join(realpathSync.native(head), ...tail);
}

const isInside = (parent, child) => {
  const rel = relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

// Missing, empty, or recognisably an earlier build. A file, or a folder that cannot be listed, is none of these.
function isDisposable(dir) {
  if (!existsSync(dir)) return true;
  try {
    const names = readdirSync(dir);
    return names.length === 0 || names.includes('_headers');
  } catch {
    return false;
  }
}

export function safeOutDir(root, out) {
  const realRoot = realLocation(root);
  const realOut = realLocation(out);
  if (relative(realRoot, realOut) === 'dist') return true;
  // Elsewhere only inside the temp folder (for tests), never the project or a folder that holds it,
  // and never a folder that already holds someone else's files.
  if (relative(realRoot, realOut) === '' || isInside(realRoot, realOut) || isInside(realOut, realRoot)) return false;
  return isInside(realLocation(tmpdir()), realOut) && isDisposable(realOut);
}
