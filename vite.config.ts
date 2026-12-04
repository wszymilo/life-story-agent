import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'

const certsDir = path.resolve(__dirname, 'certs')
const certsExist = fs.existsSync(path.join(certsDir, 'localhost-key.pem'))
// E2E-only escape hatch: the Auth emulator is plain HTTP, so Playwright sets
// VITE_E2E_HTTP=1 to keep the dev server on HTTP. Unset behaves as before.
const useHttps = certsExist && process.env.VITE_E2E_HTTP !== '1'
const isE2E = process.env.VITE_E2E_HTTP === '1'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // E2E writes traces and storage state mid-run; watching them triggers
    // full-page reloads that abort the test. Production/dev keeps Vite defaults.
    ...(isE2E
      ? {
          watch: {
            ignored: [
              '**/e2e/artifacts/**',
              '**/e2e/.auth/**',
              '**/playwright-report/**',
              '**/test-results/**',
            ],
          },
        }
      : {}),
    ...(useHttps
      ? {
          https: {
            key: fs.readFileSync(path.join(certsDir, 'localhost-key.pem')),
            cert: fs.readFileSync(path.join(certsDir, 'localhost.pem')),
          },
        }
      : {}),
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Playwright specs live under e2e/ and must not be collected by Vitest.
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
})
