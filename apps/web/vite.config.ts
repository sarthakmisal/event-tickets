import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** Asks for the two title and text fonts together with the page, so text does not jump when they arrive. */
const preloadFonts = (): Plugin => ({
  name: 'preload-fonts',
  transformIndexHtml: {
    order: 'post',
    handler: (_html, { bundle }) =>
      Object.keys(bundle ?? {})
        .filter((f) => /anek-(wide-)?latin.*\.woff2$/.test(f))
        .map((f) => ({
          tag: 'link',
          attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${f}`, crossorigin: '' },
          injectTo: 'head' as const,
        })),
  },
});

/** Writes .br and .gz copies next to each text file; the API serves them as they are (shared/web.ts). */
const precompress = (): Plugin => {
  let outDir = 'dist';
  return {
    name: 'precompress',
    apply: 'build',
    configResolved: (c) => {
      outDir = join(c.root, c.build.outDir);
    },
    closeBundle: () => {
      for (const file of readdirSync(outDir, { recursive: true }) as string[]) {
        if (!/\.(js|css|html|svg)$/.test(file)) continue;
        const path = join(outDir, file);
        const body = readFileSync(path);
        const params = { [constants.BROTLI_PARAM_QUALITY]: 11 };
        writeFileSync(`${path}.br`, brotliCompressSync(body, { params }));
        writeFileSync(`${path}.gz`, gzipSync(body, { level: 9 }));
      }
    },
  };
};

// `vite build --mode demo` produces ONE self-contained html file that runs on an in-memory API (no backend).
export default defineConfig(({ mode }) => {
  const demo = mode === 'demo';
  return {
    plugins: [react(), ...(demo ? [viteSingleFile()] : [preloadFonts(), precompress()])],
    define: { __DEMO__: JSON.stringify(demo) },
    build: {
      outDir: demo ? 'dist-demo' : 'dist',
      target: 'es2022',
      // Fonts stay separate files: inside the CSS they would load even where unused.
      ...(demo ? {} : { assetsInlineLimit: 0 }),
    },
    server: {
      port: 5173,
      // 127.0.0.1 (not localhost): on Windows/Node 18+ localhost can resolve to ::1 and the proxy fails.
      proxy: { '/api': process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3000' },
    },
  };
});
