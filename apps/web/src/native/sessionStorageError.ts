/** The phone did not give the app its session token back. */
export class SessionStorageError extends Error {
  constructor(cause: unknown) {
    super('the session could not be read from the phone', { cause })
    this.name = 'SessionStorageError'
  }
}
