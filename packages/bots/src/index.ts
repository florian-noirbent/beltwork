/**
 * `@beltwork/bots`: how a bot player behaves. It has no I/O of its own: the process that runs the
 * bots passes the game API, the language model, the clock and the recorder (`ports.ts`).
 */
export * from './ports.js'
export * from './session.js'
