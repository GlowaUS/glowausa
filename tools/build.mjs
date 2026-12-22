// Builds dist/, the folder that gets published. The steps are listed in docs/ARCHITECTURE.md, "The build".
// Rule of the file: any problem means no dist/ at all, so a half-checked site cannot be published.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeProduct, liveProducts, loadCatalog, validateCatalog } from './lib/catalog.mjs';
import { checkHomePage } from './lib/homecheck.mjs';
import { safeOutDir } from './lib/outdir.mjs';
import { scanRepository, scanTree } from './lib/secrets.mjs';
import { robotsTxt, sitemapXml } from './lib/sitemap.mjs';

// Read only by GitHub Pages.
const NOT_PUBLISHED = new Set(['CNAME', '.nojekyll']);
// Local secret files. git ignores them, but a copy of site/ would publish them.
const SECRET_FILE = /^(\.env(\..*)?|\.dev\.vars(\..*)?)$/i;
// The only kinds of files that are published. Anything else in site/ stops the build: add a kind here only on purpose.
const PUBLISHED = new Set(['.html', '.css', '.js', '.jpg', '.jpeg', '.png', '.webp', '.ico', '.mp3', '.mp4', '.woff2']);
// Folders of tools and build output, never part of the site. Folders starting with a dot are refused as well.
const NOT_SITE_FOLDERS = new Set(['node_modules', 'dist']);

export async function build({ rootDir, outDir, checkOnly = false, generatePages, writeHeaders, log = console.log }) {
  const root = resolve(rootDir);
  const out = resolve(outDir ?? join(root, 'dist'));
  const problems = [];

  const fail = () => {
    problems.forEach((text, i) => log(`${i + 1}. ${text}`));
    log(`${checkOnly ? 'Check' : 'Build'} failed: ${problems.length} problem(s).`);
    return { ok: false, problems };
  };

  // Decided before anything is deleted: an unsafe folder is never touched, not even to clean up.
  if (!checkOnly && !safeOutDir(root, out)) {
    problems.push(`refusing to use "${out}" as the output folder: it must be <root>/dist, or a new or earlier build folder inside the system temp folder`);
    return fail();
  }
  // An old dist/ must not survive a failed build and get published by mistake.
  const clean = () => {
    if (!checkOnly) rmSync(out, { recursive: true, force: true });
  };
  clean();

  const catalog = runChecks(root, problems);
  if (!checkOnly) {
    generatePages ??= await loadStep('./pages.mjs', 'generatePages', problems);
    writeHeaders ??= await loadStep('./headers.mjs', 'writeHeaders', problems);
  }
  if (problems.length) return fail();

  if (checkOnly) {
    log(`Check passed: ${liveProducts(catalog).length} live product(s), nothing written.`);
    return { ok: true, problems };
  }

  let pages;
  let files;
  try {
    copySite(join(root, 'site'), out);

    pages = await generatePages({ catalog, rootDir: root, distDir: out });
    if (!Array.isArray(pages)) throw new Error('generatePages must return the list of files it wrote');
    pages = pages.map((p) => String(p).replaceAll('\\', '/'));
    for (const page of pages) {
      if (isAbsolute(page) || page.split('/').includes('..') || !existsSync(join(out, page))) {
        throw new Error(`generatePages reported "${page}", which is not a file it wrote inside dist/`);
      }
    }

    const paths = ['/', ...pages.map((p) => p.match(/^(shop\/[^/]+\/)index\.html$/)?.[1]).filter(Boolean).map((p) => `/${p}`)];
    writeFileSync(join(out, 'sitemap.xml'), sitemapXml(catalog.site.origin, paths));
    writeFileSync(join(out, 'robots.txt'), robotsTxt(catalog.site.origin));

    // Last, because the security policy is computed from the pages that will be served.
    await writeHeaders({ distDir: out, catalog });
    if (!existsSync(join(out, '_headers'))) throw new Error('writeHeaders did not write dist/_headers (the security headers)');

    for (const s of scanTree(out)) problems.push(`secret in dist/${s.file} line ${s.line}: ${s.kind}`);
    files = countFiles(out);
  } catch (err) {
    problems.push(err.message);
  }
  if (problems.length) {
    clean();
    return fail();
  }

  log(`Build done: ${liveProducts(catalog).length} live product(s), ${pages.length} file(s) from the page generator, ${files} files in ${out}`);
  return { ok: true, problems, pages, files };
}

/** Steps 1 and 2. Every check runs even when an earlier one failed, so the list is complete. */
function runChecks(root, problems) {
  const siteDir = join(root, 'site');
  const attempt = (what, fn) => {
    try {
      fn();
    } catch (err) {
      problems.push(`${what} could not run: ${err.message}`);
    }
  };

  let catalog;
  attempt('catalogue check', () => {
    catalog = loadCatalog(root);
    problems.push(...validateCatalog(catalog, { siteDir }));
  });
  if (catalog && homeProduct(catalog)) {
    attempt('home page check', () => problems.push(...checkHomePage(readFileSync(join(siteDir, 'index.html'), 'utf8'), catalog)));
  }
  attempt('secret scan', () => {
    // site/ is scanned on its own too: a file git ignores there would still be published.
    const found = [...scanRepository(root), ...scanTree(siteDir).map((s) => ({ ...s, file: `site/${s.file}` }))];
    problems.push(...new Set(found.map((s) => `secret in ${s.file} line ${s.line}: ${s.kind}`)));
  });
  return catalog;
}

async function loadStep(specifier, name, problems) {
  const file = `tools/${specifier.slice(2)}`;
  try {
    const fn = (await import(specifier))[name];
    if (typeof fn === 'function') return fn;
    problems.push(`${file} does not export ${name}(); the site cannot be built without it`);
  } catch (err) {
    problems.push(`cannot load ${file} (${err.code ?? err.message}); the site cannot be built without it`);
  }
  return undefined;
}

function copySite(from, to, folder = 'site') {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (folder === 'site' && NOT_PUBLISHED.has(entry.name)) continue;
    const source = join(from, entry.name);
    const name = `${folder}/${entry.name}`;
    if (SECRET_FILE.test(entry.name)) throw new Error(`${entry.name} in ${folder}/ would be published; move it out`);
    if (entry.name.startsWith('.')) throw new Error(`${name}: names starting with a dot are not published; move it out of site/`);
    // A link could pull a file from anywhere on the machine into the published folder.
    if (!entry.isDirectory() && !entry.isFile()) throw new Error(`${name} is a link or special file; only real files are published`);
    if (entry.isDirectory()) {
      if (NOT_SITE_FOLDERS.has(entry.name.toLowerCase())) throw new Error(`${name}/ is not part of a site; move it out of site/`);
      copySite(source, join(to, entry.name), name);
    } else {
      if (!PUBLISHED.has(extname(entry.name).toLowerCase())) {
        throw new Error(`${name} is not a kind of file the site publishes; move it out of site/, or add its extension to PUBLISHED in tools/build.mjs on purpose`);
      }
      copyFileSync(source, join(to, entry.name));
    }
  }
}

function countFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? countFiles(join(dir, e.name)) : 1), 0);
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && relative(resolve(process.argv[1]), self) === '') {
  const args = process.argv.slice(2);
  // A mistyped --check must not turn into a full build.
  const unknown = args.filter((a) => a !== '--check');
  if (unknown.length) {
    console.error(`unknown option: ${unknown.join(' ')} (the only option is --check)`);
    process.exitCode = 1;
  } else {
    const result = await build({ rootDir: dirname(dirname(self)), checkOnly: args.includes('--check') });
    if (!result.ok) process.exitCode = 1;
  }
}
