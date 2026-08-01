import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  root: './',
  // Relative base so the site works both at a user page (/) and a project
  // page (/ruby-english-creator/).
  base: './',
  define: {
    // svg2ttf's CommonJS entry references __dirname at module scope.
    __dirname: '""',
  },
  resolve: {
    alias: {
      svg2ttf: path.resolve(dirname, '../node_modules/svg2ttf/index.js'),
      svgpath: path.resolve(dirname, '../node_modules/svgpath/index.js'),
      // svg2ttf pulls in node's path for a basename() call it never needs in
      // the browser.
      path: path.resolve(dirname, './path-shim.ts'),
    },
  },
  server: {
    port: 3000,
    open: false,
  },
  // Bind the preview server to the IPv4 loopback explicitly. Vite's default
  // host is "localhost", which Node resolves verbatim — on CI runners that is
  // ::1 first, so the server ends up IPv6-only while the e2e suite polls
  // 127.0.0.1 and waits forever.
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  build: {
    outDir: '../dist-site',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: path.resolve(dirname, 'index.html'),
        demo: path.resolve(dirname, 'demo.html'),
      },
    },
  },
})
