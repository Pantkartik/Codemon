import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from"@tailwindcss/vite"
// https://vite.dev/config/
export default defineConfig({
  resolve: {
    alias: [
      // y-monaco would otherwise bundle a second, unused copy of Monaco (see the shim for why).
      { find: /^monaco-editor\/esm\/vs\/editor\/editor\.api\.js$/, replacement: fileURLToPath(new URL("./src/features/editor/monacoShim.js", import.meta.url)) },
    ],
  },
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true
      }
    }
  }
})
