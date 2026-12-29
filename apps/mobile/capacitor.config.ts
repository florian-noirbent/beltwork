import type { CapacitorConfig } from '@capacitor/cli'

/** The colour behind the page: around the notch, under the system bars and before the first paint. */
const BACKGROUND_COLOR = '#060a13'

const config: CapacitorConfig = {
  // Both stores fix it at the first publication.
  appId: 'uk.nofl.beltwork',
  appName: 'Beltwork',
  // The web client built for the app (`npm run build:web`).
  webDir: 'www',
  backgroundColor: BACKGROUND_COLOR,
  zoomEnabled: false,
  plugins: {
    SplashScreen: {
      // The web client hides it once it knows whether the player is signed in. This is the longest it
      // may take, on a slow network.
      launchShowDuration: 3000,
      backgroundColor: BACKGROUND_COLOR,
    },
  },
}

export default config
