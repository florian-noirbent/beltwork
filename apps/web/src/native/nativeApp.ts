/**
 * Whether this build is the page of the Android and iOS apps (`apps/mobile`), from the
 * `VITE_NATIVE_APP` of the build. It never changes at run time, so the web build leaves out the code
 * behind it.
 */
export function isNativeApp(): boolean {
  return import.meta.env.VITE_NATIVE_APP === 'true'
}
