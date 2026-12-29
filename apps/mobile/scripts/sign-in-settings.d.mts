type SignInVariables = {
  VITE_APP_GOOGLE_CLIENT_ID: string
  VITE_APP_GOOGLE_ON_IOS: string
  VITE_APP_APPLE_SIGN_IN: string
}

export function readSignInVariables(file: string): SignInVariables
export function toSignInVariables(text: string): SignInVariables
