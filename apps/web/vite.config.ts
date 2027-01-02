import { fileURLToPath } from 'node:url'
import { lingui } from '@lingui/vite-plugin'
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
  plugins: [
    // A text without its translation or with a broken one fails the build.
    lingui({
      configPath: fileURLToPath(new URL('../../lingui.config.ts', import.meta.url)),
      macroTransform: true,
      failOnMissing: true,
      failOnCompileError: true,
    }),
    react(),
    tailwindcss(),
    contentSecurityPolicyPlugin(),
    optimizedImagesPlugin(),
  ],
  resolve: {
    conditions,
    // The module that Lingui writes into the compiled texts (`runtimeConfigModule` of its config).
    alias: { '@/i18n': fileURLToPath(new URL('./src/i18n', import.meta.url)) },
  },
  // `build/prerender.ts` reads the files to preload from it, and removes it.
  build: { manifest: true },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
  },
})
