export async function withProgressTimeout<T>(
  timeoutMs: number,
  error: Error,
  run: (signal: AbortSignal, reportProgress: () => void) => Promise<T>
): Promise<T> {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(error)
      try {
        controller.abort(error)
      } catch {
        // Ignore synchronous abort listener failures so the timer cannot throw uncaught.
      }
    }, timeoutMs)
  })

  try {
    const reportProgress = () => {
      if (!controller.signal.aborted) timer?.refresh()
    }
    return await Promise.race([timeout, run(controller.signal, reportProgress)])
  } finally {
    clearTimeout(timer)
    timer = undefined
  }
}
