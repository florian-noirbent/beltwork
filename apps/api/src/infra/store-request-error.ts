/** A store that did not answer as it should. `askProvider` logs the status. */
export class StoreRequestError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'StoreRequestError'
  }
}
