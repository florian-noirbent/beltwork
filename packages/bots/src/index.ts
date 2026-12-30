/**
 * How a bot player behaves. It has no I/O of its own: the process that runs the bots passes
 * everything (`ports.ts`).
 */
export * from './ports.js'
export * from './session.js'
export { isRestDay } from './play/restDays.js'
