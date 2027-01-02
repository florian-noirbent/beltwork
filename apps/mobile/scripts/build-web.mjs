import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import path from 'node:path'
import { readSignInVariables } from './sign-in-settings.mjs'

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
    ...readSignInVariables(path.join(mobileRoot, 'ios/App/SignIn.xcconfig')),
    // None works inside an app: the phone has its own sign-ins, and the stores refuse Stripe.
    VITE_GOOGLE_CLIENT_ID: '',
    VITE_APPLE_CLIENT_ID: '',
    VITE_STRIPE_PUBLISHABLE_KEY: '',
  },
})

// The apps have no landing page, and nothing in them reads the manifest of the build.
rmSync(path.join(outputDirectory, 'img/landing'), { recursive: true, force: true })
rmSync(path.join(outputDirectory, '.vite'), { recursive: true, force: true })
