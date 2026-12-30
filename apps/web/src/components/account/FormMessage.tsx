export type FormMessageValue = { kind: 'saved' | 'failed'; text: string }

/** Says how a form ended: a saved one politely, a failed one as an alert. */
export function FormMessage({ message }: { message: FormMessageValue | null }) {
  if (message === null) {
    return null
  }
  const hasFailed = message.kind === 'failed'
  return (
    <p
      role={hasFailed ? 'alert' : 'status'}
      className={`m-0 animate-notice-in rounded-lg border px-3 py-2 text-sm ${
        hasFailed
          ? 'border-rose-300/30 bg-rose-950/40 text-rose-200'
          : 'border-emerald-300/30 bg-emerald-950/40 text-emerald-200'
      }`}
    >
      {message.text}
    </p>
  )
}
