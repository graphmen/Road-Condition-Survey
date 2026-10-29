import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const mobileDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(mobileDir, '..')

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // Web preview under Next.js uses /collector/; Capacitor APK needs relative paths.
  base: mode === 'capacitor' ? './' : '/collector/',
  server: {
    port: 5173,
    strictPort: true,
    host: true,
    open: '/collector/',
    fs: { allow: [repoRoot, mobileDir] },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3101',
        changeOrigin: true,
      },
    },
  },
}))
