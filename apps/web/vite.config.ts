import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defaultClientConditions } from 'vite'
import { defineConfig } from 'vitest/config'
import { contentSecurityPolicyPlugin } from './build/contentSecurityPolicy'
import { optimizedImagesPlugin } from './build/optimizedImages'

/**
 * Workspace packages (`@beltwork/contracts`) export their TypeScript sources under the
 * `@beltwork/source` condition. The dev server, the production build and the tests all resolve
 * that condition first, so the web app bundles the package sources and never needs the
 * package builds (`dist/`). Vite's default client conditions follow, so every other
 * dependency resolves as usual. `tsconfig.app.json` declares the same condition for the type
 * checker.
 */
const conditions = ['@beltwork/source', ...defaultClientConditions]

// https://vite.dev/config/
/**
 * Web build, dev-server, and test configuration. The production build writes its
 * Content-Security-Policy into `index.html` (`build/contentSecurityPolicy.ts`).
 */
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
