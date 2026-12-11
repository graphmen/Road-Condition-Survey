import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const mobileDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(mobileDir, '..')

// When VITE_AUTH_API_URL is unset, /api/auth goes to Next (which may proxy to FastAPI).
// When set to :8001, auth can call FastAPI directly; keep this proxy for same-origin :5173.
const authProxyTarget = (process.env.VITE_AUTH_API_URL || '').trim() || 'http://127.0.0.1:8001'
const useDirectAuthProxy = Boolean((process.env.VITE_AUTH_API_URL || '').trim())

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
      ...(useDirectAuthProxy
        ? {
            '/api/auth': {
              target: authProxyTarget,
              changeOrigin: true,
            },
          }
        : {}),
      '/api': {
        target: 'http://127.0.0.1:3101',
        changeOrigin: true,
      },
    },
  },
}))
