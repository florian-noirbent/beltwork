import { useState } from 'react'

export type NewPassword = {
  password: string
  confirmation: string
  setPassword: (value: string) => void
  setConfirmation: (value: string) => void
  isConfirmed: boolean
}

/** A new password typed twice, for `NewPasswordFields`. */
export function useNewPassword(): NewPassword {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  return {
    password,
    confirmation,
    setPassword,
    setConfirmation,
    isConfirmed: password === confirmation,
  }
}
