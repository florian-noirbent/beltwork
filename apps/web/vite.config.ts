import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defaultClientConditions } from 'vite'
import { defineConfig } from 'vitest/config'
import { contentSecurityPolicyPlugin } from './build/contentSecurityPolicy'
import { optimizedImagesPlugin } from './build/optimizedImages'

/**
 * Workspace packages export their TypeScript sources under the `@beltwork/source` condition, so the
 * web app never needs the package builds. Vite's default client conditions follow.
 * `tsconfig.app.json` declares the same condition for the type checker.
 */
const conditions = ['@beltwork/source', ...defaultClientConditions]

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), contentSecurityPolicyPlugin(), optimizedImagesPlugin()],
  resolve: {
    conditions,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
  },
})
