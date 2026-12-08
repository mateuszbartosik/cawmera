const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Counts down in whole seconds, by the clock: a late timer never stretches a second. False when the
 * capture was cancelled meanwhile.
 */
export async function countDown(seconds: number, hooks: { onTick(remaining: number): void; isCancelled(): boolean }): Promise<boolean> {
  const end = performance.now() + seconds * 1000
  let shown = 0
  for (;;) {
    if (hooks.isCancelled()) return false
    const remaining = Math.ceil((end - performance.now()) / 1000)
    if (remaining <= 0) return true
    if (remaining !== shown) {
      shown = remaining
      hooks.onTick(remaining)
    }
    await wait(Math.min(100, Math.max(10, end - performance.now() - (remaining - 1) * 1000)))
  }
}
