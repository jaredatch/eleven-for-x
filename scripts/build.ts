// Builds the extension into dist/. One output works in both Firefox and Chrome.
//   node scripts/build.ts          production build
//   node scripts/build.ts --dev    one-off dev build, with inline source maps
//   node scripts/build.ts --watch  dev build that rebuilds on change
//   ELEVEN_FEED=release/lists/accounts-v1.json node scripts/build.ts --dev
//                                  dev build with a local list feed (see scripts/lists.ts)
//   ELEVEN_OUT=<dir> node scripts/build.ts
//                                  build into <dir> instead of dist/

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const dev = watch || process.argv.includes('--dev');
const outdir = process.env.ELEVEN_OUT || 'dist';
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

function copyStatic() {
  const manifest = JSON.parse(readFileSync('src/manifest.json', 'utf8'));
  manifest.version = pkg.version;
  writeFileSync(`${outdir}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  cpSync('src/ui/popup/popup.html', `${outdir}/popup.html`);
  cpSync('src/icons', `${outdir}/icons`, { recursive: true });
}

rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });

const options: esbuild.BuildOptions = {
  entryPoints: {
    content: 'src/content/index.ts',
    page: 'src/page/index.ts',
    background: 'src/background/index.ts',
    popup: 'src/ui/popup/popup.ts',
  },
  outdir,
  bundle: true,
  format: 'iife',
  // Chrome 123: the first with light-dark(), which Eleven's own UI relies on.
  target: ['chrome123', 'firefox142'],
  // Shadow DOM styles are imported as strings; everything else bundles into a sibling .css file.
  loader: { '.shadow.css': 'text', '.svg': 'text' },
  // ELEVEN_FEED=<file from scripts/lists.ts> bundles that feed, so the bot filter can be tried
  // without the published one. Dev builds only.
  define: {
    ELEVEN_DEV_FEED: JSON.stringify(
      dev && process.env.ELEVEN_FEED ? readFileSync(process.env.ELEVEN_FEED, 'utf8') : '',
    ),
  },
  sourcemap: dev ? 'inline' : false,
  // Readable output keeps AMO review simple.
  minify: false,
  legalComments: 'none',
  logLevel: 'info',
  plugins: [{ name: 'static', setup: (build) => build.onEnd(copyStatic) }],
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
