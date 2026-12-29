import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import path from 'node:path'

/**
 * Builds the web client for the apps into `www`, which `cap sync` copies into both projects.
 * `BELTWORK_SERVER_URL` is the game server that the app plays on.
 */

const PUBLIC_SERVER_URL = 'https://beltwork.nofl.uk'

const mobileRoot = path.resolve(import.meta.dirname, '..')
const webRoot = path.resolve(mobileRoot, '../web')
const outputDirectory = path.join(mobileRoot, 'www')

execFileSync('npx', ['vite', 'build', '--outDir', outputDirectory, '--emptyOutDir'], {
  cwd: webRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_NATIVE_APP: 'true',
    VITE_API_URL: process.env.BELTWORK_SERVER_URL || PUBLIC_SERVER_URL,
    // The API refuses an app older than its MIN_APP_BUILD.
    VITE_APP_BUILD: process.env.APP_BUILD_NUMBER ?? '',
    // Neither works inside an app: Google refuses its web sign-in there, and the stores Stripe.
    VITE_GOOGLE_CLIENT_ID: '',
    VITE_STRIPE_PUBLISHABLE_KEY: '',
  },
})

// Of the landing page, which the apps do not have.
rmSync(path.join(outputDirectory, 'img/landing'), { recursive: true, force: true })
rmSync(path.join(outputDirectory, 'robots.txt'), { force: true })
