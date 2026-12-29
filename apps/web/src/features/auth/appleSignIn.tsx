import { lazy, Suspense, type ComponentProps } from 'react'
import { isNativeApp } from '../../native/nativeApp'

/** Apple's buttons, which only the iPhone app has. Everywhere else they show nothing. */

const NativeAppleSignIn = isNativeApp()
  ? lazy(() =>
      import('../../native/AppleSignIn').then((module) => ({ default: module.AppleSignIn })),
    )
  : null

const NativeLinkApple = isNativeApp()
  ? lazy(() => import('../../native/AppleSignIn').then((module) => ({ default: module.LinkApple })))
  : null

type AppleSignInModule = typeof import('../../native/AppleSignIn')

export function AppleSignIn(props: ComponentProps<AppleSignInModule['AppleSignIn']>) {
  return NativeAppleSignIn === null ? null : (
    <Suspense fallback={null}>
      <NativeAppleSignIn {...props} />
    </Suspense>
  )
}

export function LinkApple(props: ComponentProps<AppleSignInModule['LinkApple']>) {
  return NativeLinkApple === null ? null : (
    <Suspense fallback={null}>
      <NativeLinkApple {...props} />
    </Suspense>
  )
}
