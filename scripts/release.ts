// Packages a release: a clean production build, then the three files the stores ask for.
//   node scripts/release.ts [outdir]   default: release/
//
//   <outdir>/eleven-<version>-chrome.zip    Chrome Web Store
//   <outdir>/eleven-<version>-firefox.zip   addons.mozilla.org
//   <outdir>/eleven-<version>-source.zip    the source AMO asks for when code is bundled
//
// The two extension zips hold the same scripts and differ only in manifest.json: each store gets
// the keys its browser reads (see `manifests` below). The build is staged in <outdir>/chrome and
// <outdir>/firefox, never dist/, and both folders stay behind so the exact build that was zipped
// can be loaded unpacked for a last look.
//
// Zips are written here rather than by a zip tool so they are the same bytes on every machine:
// entries sorted, one fixed timestamp. Building twice from the same sources with the same Node
// gives identical files, which is what lets an AMO reviewer reproduce the Firefox zip.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

/**
 * Everything that goes in the source zip, by top-level name. A git checkout zips its tracked
 * files (and fails if one is outside this list, so the list can't fall behind); a tree without
 * git history, such as the unpacked source zip itself, zips these.
 */
const SOURCE = [
  '.env.local.example',
  '.github',
  '.gitignore',
  'AGENTS.md',
  'ATTRIBUTIONS.md',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'PRIVACY.md',
  'README.md',
  'SECURITY.md',
  'assets',
  'biome.json',
  'package-lock.json',
  'package.json',
  'scripts',
  'src',
  'tests',
  'tsconfig.json',
  'vitest.config.ts',
];

type Manifest = Record<string, unknown> & { background: Record<string, unknown> };

/**
 * src/manifest.json serves both browsers so that one dist/ loads in either during development.
 * A store build drops what its browser doesn't read:
 *   Chrome   `background.scripts` (an error before Chrome 121, a warning since) and
 *            `browser_specific_settings` (an unknown key, also a warning).
 *   Firefox  `background.service_worker` (ignored, and a warning from AMO's linter) and
 *            `minimum_chrome_version`.
 */
const manifests: Record<'chrome' | 'firefox', (manifest: Manifest) => void> = {
  chrome(manifest) {
    delete manifest.background.scripts;
    delete manifest.browser_specific_settings;
  },
  firefox(manifest) {
    delete manifest.background.service_worker;
    delete manifest.minimum_chrome_version;
  },
};

interface Entry {
  /** Path inside the zip, with forward slashes. */
  name: string;
  data: Buffer;
}

/** A zip file of `entries`: deflated, sorted by name, every timestamp 1980-01-01. */
function zip(entries: Entry[]): Buffer {
  const DATE = 0x21; // 1980-01-01 in DOS format, the earliest a zip can say.
  const UTF8_NAMES = 0x0800;
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;

  for (const { name, data } of [...entries].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = Buffer.from(name);
    const deflated = deflateRawSync(data, { level: 9 });
    const method = deflated.length < data.length ? 8 : 0;
    const body = method ? deflated : data;

    // Shared by the entry's own header and its line in the directory at the end of the file.
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0); // Version needed to read it: 2.0.
    fields.writeUInt16LE(UTF8_NAMES, 2);
    fields.writeUInt16LE(method, 4);
    fields.writeUInt16LE(0, 6); // Time.
    fields.writeUInt16LE(DATE, 8);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(body.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(path.length, 22);
    fields.writeUInt16LE(0, 24); // No extra field.

    const local = Buffer.alloc(4);
    local.writeUInt32LE(0x04034b50);
    locals.push(local, fields, path, body);

    const central = Buffer.alloc(6);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4); // Written on Unix, so the attributes below are a file mode.
    // No comment, disk 0, no internal attributes; then the mode and where the entry starts.
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6); // A regular file, rw-r--r--.
    tail.writeUInt32LE(offset, 10);
    directory.push(central, fields, tail, path);

    offset += 4 + fields.length + path.length + body.length;
  }

  const directorySize = directory.reduce((size, part) => size + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...directory, end]);
}

/** Every file under `dir`, as zip entries named relative to `root`. */
function filesIn(dir: string, root = dir): Entry[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const path = join(dir, item.name);
    if (item.isDirectory()) return filesIn(path, root);
    if (!item.isFile() || item.name === '.DS_Store') return [];
    return [{ name: relative(root, path).split(sep).join('/'), data: readFileSync(path) }];
  });
}

const git = (...args: string[]) => spawnSync('git', args, { encoding: 'utf8' });

/** The files for the source zip: what git tracks, or the `SOURCE` list where there is no history. */
function sourceFiles(): Entry[] {
  if (git('rev-parse', '--verify', '--quiet', 'HEAD').status !== 0) {
    console.log('No git history here: the source zip is built from the list in scripts/release.ts');
    return SOURCE.flatMap((name) => {
      const found = readdirSync('.', { withFileTypes: true }).find((item) => item.name === name);
      if (!found) return [];
      return found.isDirectory() ? filesIn(name, '.') : [{ name, data: readFileSync(name) }];
    });
  }
  if (git('status', '--porcelain').stdout.trim()) {
    console.warn('Uncommitted changes: these zips will not match any commit or tag.');
  }
  const tracked = git('ls-files', '-z').stdout.split('\0').filter(Boolean);
  const stray = tracked.filter((name) => !SOURCE.includes(name.split('/')[0] ?? ''));
  if (stray.length) {
    throw new Error(`Tracked but not in SOURCE (scripts/release.ts): ${stray.join(', ')}`);
  }
  return tracked.map((name) => ({ name, data: readFileSync(name) }));
}

function write(file: string, entries: Entry[]) {
  const data = zip(entries);
  writeFileSync(file, data);
  const hash = createHash('sha256').update(data).digest('hex');
  const size = `${(data.length / 1024).toFixed(1)} kB`;
  console.log(`${file}  ${entries.length} files, ${size}\n  sha256 ${hash}`);
}

if (import.meta.filename === process.argv[1]) {
  const out = process.argv[2] ?? 'release';
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  const stage = { chrome: join(out, 'chrome'), firefox: join(out, 'firefox') };

  // One production build, with nothing from the environment bundled into it.
  const env: NodeJS.ProcessEnv = { ...process.env, ELEVEN_OUT: stage.firefox };
  delete env.ELEVEN_FEED;
  const build = spawnSync(process.execPath, ['scripts/build.ts'], { env, stdio: 'inherit' });
  if (build.status !== 0) process.exit(build.status ?? 1);
  rmSync(stage.chrome, { recursive: true, force: true });
  cpSync(stage.firefox, stage.chrome, { recursive: true });

  for (const browser of ['chrome', 'firefox'] as const) {
    const file = join(stage[browser], 'manifest.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
    if (manifest.version !== version) throw new Error(`${file} is not version ${version}`);
    manifests[browser](manifest);
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    write(join(out, `eleven-${version}-${browser}.zip`), filesIn(stage[browser]));
  }

  write(join(out, `eleven-${version}-source.zip`), sourceFiles());
}
