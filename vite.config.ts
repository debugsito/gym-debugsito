import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
  },
  publicDir: 'public',
  plugins: [{
    name: 'ruta-offline',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = ['exercises.json', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
      const outputs = Object.keys(bundle).filter(name => name === 'index.html' || name.startsWith('assets/')).sort();
      const urls = [...files, ...outputs].map(name => '/' + name);
      const hash = createHash('sha256').update(JSON.stringify(urls));
      for (const name of files) hash.update(readFileSync('public/' + name));
      for (const name of outputs) {
        const output = bundle[name];
        hash.update(output.type === 'asset' ? output.source : output.code);
      }
      const worker = readFileSync('scripts/sw.js', 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: worker.replace('__BUILD_ID__', hash.update(worker).digest('hex').slice(0, 16))
          .replace('__PRECACHE_URLS__', JSON.stringify(urls)),
      });
    },
  }],
});
