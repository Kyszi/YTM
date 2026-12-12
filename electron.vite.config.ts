import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

/** The dev server needs localhost websockets for hot reload; the shipped app must not allow any network connect-src. */
const strictProductionCsp = (): Plugin => ({
  name: 'strict-production-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace(' ws://localhost:* http://localhost:*', '')
})

export default defineConfig({
  main: {
    build: {
      outDir: 'out/main',
      minify: true,
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') }
      }
    }
  },
  preload: {
    build: {
      outDir: 'out/preload',
      minify: true,
      // Sandboxed preloads cannot require() sibling files: build every entry in isolation (shared code is inlined into each
      // preload instead of being split into a chunk). tests/preload-bundles.test.ts guards this.
      isolatedEntries: true,
      rollupOptions: {
        input: {
          shell: resolve(__dirname, 'src/preload/shell.ts'),
          'ytm-relay': resolve(__dirname, 'src/preload/ytm-relay.ts'),
          signin: resolve(__dirname, 'src/preload/signin.ts')
        },
        // Sandboxed preloads must be a single CommonJS file each.
        output: { format: 'cjs', entryFileNames: '[name].js' }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: {
      outDir: resolve(__dirname, 'out/renderer'),
      emptyOutDir: true,
      // electron-vite leaves the renderer unminified by default. Every window (the title bar runs the whole time) parses
      // this code, and V8 keeps each script's source text in memory for as long as the page lives.
      minify: true,
      cssMinify: true,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          // The always-on title bar gets its own page without React; see src/renderer/titlebar.ts.
          titlebar: resolve(__dirname, 'src/renderer/titlebar.html')
        }
      }
    },
    plugins: [react(), tailwindcss(), strictProductionCsp()]
  }
})
