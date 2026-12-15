import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const apiRoot = fileURLToPath(new URL('../..', import.meta.url))

/** How a process ended, and everything it wrote. */
export type ProcessResult = { code: number | null; stdout: string; stderr: string }

/** A running entry point of the API workspace. */
export type EntryPointProcess = {
  /** Standard output and standard error so far, in the order they arrived. */
  output: () => string
  /**
   * Resolves once the output contains `text`. Rejects if the process exits first or `timeoutMs`
   * passes.
   */
  waitForOutput: (text: string, timeoutMs?: number) => Promise<void>
  /** Sends a signal, such as `SIGTERM`. */
  kill: (signal: NodeJS.Signals) => void
  /** Resolves when the process exits. */
  exited: Promise<ProcessResult>
}

/**
 * Starts an entry point of the API workspace (`src/index.ts` or `src/worker.ts`) as a child
 * process, on the TypeScript sources through tsx, as `npm run dev` does without the watcher.
 *
 * @param entry Path of the entry point, relative to `apps/api`.
 * @param env Variables added to this process's environment.
 * @returns The running process.
 */
export function startEntryPoint(entry: string, env: NodeJS.ProcessEnv): EntryPointProcess {
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', '--conditions=@beltwork/source', entry],
    {
      cwd: apiRoot,
      env: { ...process.env, ...env },
    },
  )
  let stdout = ''
  let stderr = ''
  let combined = ''
  const outputListeners = new Set<() => void>()
  const notify = () => {
    for (const listener of outputListeners) {
      listener()
    }
  }
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString()
    combined += chunk.toString()
    notify()
  })
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString()
    combined += chunk.toString()
    notify()
  })

  let hasExited = false
  const exited = new Promise<ProcessResult>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      hasExited = true
      notify()
      resolve({ code, stdout, stderr })
    })
  })

  function waitForOutput(text: string, timeoutMs = 20_000): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        finish(
          new Error(`no "${text}" within ${timeoutMs} ms in the output of ${entry}:\n${combined}`),
        )
      }, timeoutMs)
      const check = () => {
        if (combined.includes(text)) {
          finish()
        } else if (hasExited) {
          finish(new Error(`${entry} exited before writing "${text}":\n${combined}`))
        }
      }
      function finish(error?: Error) {
        clearTimeout(timer)
        outputListeners.delete(check)
        if (error) {
          reject(error)
        } else {
          resolve()
        }
      }
      outputListeners.add(check)
      check()
    })
  }

  return {
    output: () => combined,
    waitForOutput,
    kill: (signal) => {
      child.kill(signal)
    },
    exited,
  }
}
