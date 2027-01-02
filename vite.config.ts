import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * For the coverage check (tools/coverage.ts), which needs source maps to read
 * what the browser tests ran. `hidden` leaves the scripts themselves byte for
 * byte as they would have been, and the maps are moved out before anything can
 * publish them. What an earlier build's tests ran goes with them: it is
 * positions in files that no longer exist.
 */
const COVERAGE = process.env.COVERAGE === '1';
const keepMapsAside = (): Plugin => ({
  name: 'keep-maps-aside',
  writeBundle() {
    const assets = path.resolve(import.meta.dirname, 'dist/assets');
    const kept = path.resolve(import.meta.dirname, 'coverage');
    rmSync(path.join(kept, 'browser'), { recursive: true, force: true });
    rmSync(path.join(kept, 'maps'), { recursive: true, force: true });
    mkdirSync(path.join(kept, 'maps'), { recursive: true });
    for (const file of readdirSync(assets)) {
      if (file.endsWith('.map')) renameSync(path.join(assets, file), path.join(kept, 'maps', file));
    }
  },
});

// `base` is set from BASE_PATH so the same build works on a user/org Pages site
// (served at /) and on a project Pages site (served at /<repo>/).
export default defineConfig({
  root: 'web',
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), COVERAGE && keepMapsAside()],
  define: {
    // FIVB's tournament photographs, off until FIVB agrees to their use. A
    // constant rather than an environment read at runtime, so a build without
    // the switch drops the photo strip's dynamic import as dead code: no
    // chunk, no stylesheet rules, no string a reader could find. The same
    // variable makes ingest/photos.ts write the photo files; see there.
    __TOURNAMENT_PHOTOS__: JSON.stringify(process.env.TOURNAMENT_PHOTOS === '1'),
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    sourcemap: COVERAGE && 'hidden',
    // dist/.vite/manifest.json: which chunks each page needs. The prerenderer
    // reads it to preload them from each page's head — see `routeChunks` in
    // ingest/prerender.ts.
    manifest: true,
    // One stylesheet for every page, as before the pages were split into
    // chunks. Split per page, a component's look came to depend on which
    // other page's CSS happened to be loaded: the tournament page leaned on
    // `.sr-only` from the table, `.segmented` from the controls and the
    // `main` layout rule from the graph, and lost all three. 8 KB gzipped is
    // not worth auditing every cross-page dependency for, and the prerendered
    // markup is styled from the first paint because the sheet is in the head.
    cssCodeSplit: false,
  },
});
