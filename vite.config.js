import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { build as esbuild } from 'esbuild';
import { syncAssets } from './scripts/sync-assets.js';

function syncAssetsPlugin() {
  return {
    name: 'vite-plugin-sync-assets',
    buildStart() {
      syncAssets();
    },
  };
}

/**
 * Ensures dist/*.html work identically when:
 * 1) Opened directly from local disk via file:// (double-clicking index.html)
 * 2) Hosted inside a subfolder (e.g., Live Server /dist/ or /preview/)
 * 3) Hosted at domain root (/)
 * Converts Vite's ES module entry scripts into self-contained classic IIFE scripts
 * (avoiding browser file:// CORS blocks on type="module") and strips crossorigin attrs.
 */
function portableStaticBuildPlugin() {
  return {
    name: 'vite-plugin-portable-static',
    apply: 'build',
    async closeBundle() {
      const distDir = path.resolve('dist');
      const assetsDir = path.join(distDir, 'assets');
      if (!fs.existsSync(distDir) || !fs.existsSync(assetsDir)) return;

      const htmlFiles = fs.readdirSync(distDir).filter((f) => f.endsWith('.html'));
      const entryFilesToInline = new Set();
      const moduleChunksToRemove = new Set();

      // Identify entry JS files (not shared chunks) referenced across dist HTML pages
      for (const file of htmlFiles) {
        const htmlPath = path.join(distDir, file);
        const html = fs.readFileSync(htmlPath, 'utf8');
        const scriptMatches = [...html.matchAll(/<script\s+type="module"[^>]*src="([^"]+)"[^>]*><\/script>/gi)];
        const pageEntries = scriptMatches
          .map((m) => m[1])
          .filter((src) => !src.includes('scroll-reveal-'));

        if (pageEntries.length > 0) {
          pageEntries.forEach((src) => entryFilesToInline.add(path.join(distDir, src.replace(/^\.?\//, ''))));
          scriptMatches
            .map((m) => m[1])
            .filter((src) => src.includes('scroll-reveal-'))
            .forEach((src) => moduleChunksToRemove.add(path.join(distDir, src.replace(/^\.?\//, ''))));
        }
      }

      // Convert each entry chunk + its imported ESM chunks into a single IIFE script
      for (const entryPath of entryFilesToInline) {
        if (!fs.existsSync(entryPath)) continue;
        const result = await esbuild({
          entryPoints: [entryPath],
          bundle: true,
          format: 'iife',
          platform: 'browser',
          minify: true,
          write: false,
        });
        fs.writeFileSync(entryPath, result.outputFiles[0].text, 'utf8');
      }

      // Remove orphaned ESM-only shared JS chunks
      for (const chunkPath of moduleChunksToRemove) {
        if (fs.existsSync(chunkPath)) {
          fs.unlinkSync(chunkPath);
        }
      }

      // Update HTML files to load classic deferred scripts cleanly without CORS/module requirements
      for (const file of htmlFiles) {
        const htmlPath = path.join(distDir, file);
        let html = fs.readFileSync(htmlPath, 'utf8');

        // Remove modulepreload hints
        html = html.replace(/\s*<link\s+rel="modulepreload"[^>]*>\s*\n?/gi, '\n');

        // Remove shared scroll-reveal ESM script tag (now bundled inside entry IIFE)
        html = html.replace(/\s*<script\s+type="module"[^>]*src="[^"]*scroll-reveal-[^"]*"[^>]*><\/script>\s*\n?/gi, '\n');

        // Convert remaining entry module script tags to deferred classic scripts
        html = html.replace(
          /<script\s+type="module"(?:\s+crossorigin)?\s+src="([^"]+)"\s*><\/script>/gi,
          (_, src) => `<script defer src="${src.startsWith('/') ? '.' + src : src}"></script>`
        );

        // Remove crossorigin from stylesheet links so file:// loads styles without CORS blocking
        html = html.replace(
          /<link\s+rel="stylesheet"(?:\s+crossorigin)?\s+href="([^"]+)"\s*>/gi,
          (_, href) => `<link rel="stylesheet" href="${href.startsWith('/') ? '.' + href : href}">`
        );

        fs.writeFileSync(htmlPath, html, 'utf8');
      }
    },
  };
}

export default defineConfig({
  root: '.',
  base: './',
  plugins: [syncAssetsPlugin(), portableStaticBuildPlugin()],
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        products: 'products.html',
        product: 'product.html',
        about: 'about.html',
        contact: 'contact.html',
        quality: 'quality.html',
        solutions: 'solutions.html',
      },
    },
    outDir: 'dist',
  },
  server: {
    port: 3000,
    open: false,
  },
});

