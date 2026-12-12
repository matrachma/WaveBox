import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

// During `npm run dev`, API requests are proxied to the Go backend.
const backend = process.env.WAVEBOX_BACKEND ?? 'http://127.0.0.1:8765';

/** Stamps sw.js with a build id and the list of emitted shell assets. */
function serviceWorkerManifest(): Plugin {
  let assets: string[] = [];
  return {
    name: 'wavebox-sw-manifest',
    apply: 'build',
    generateBundle(_opts, bundle) {
      assets = Object.keys(bundle)
        .filter((f) => f.startsWith('assets/') && /\.(js|css|woff2?)$/.test(f))
        .map((f) => '/' + f);
    },
    closeBundle() {
      const sw = resolve(__dirname, 'dist/sw.js');
      if (!existsSync(sw)) return;
      const build = Date.now().toString(36);
      const src = readFileSync(sw, 'utf8')
        .replace('__WAVEBOX_BUILD__', build)
        .replace('__WAVEBOX_ASSETS__', JSON.stringify(assets));
      writeFileSync(sw, src);
      // Keep the placeholder that lets `go build` embed an empty dist/.
      writeFileSync(resolve(__dirname, 'dist/.gitkeep'), '');
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorkerManifest()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: backend, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2020',
    chunkSizeWarningLimit: 800,
  },
});
