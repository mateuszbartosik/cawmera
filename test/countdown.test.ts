import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { countDown } from '../src/renderer/src/app/countdown'

describe('the countdown loop', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }))
  afterEach(() => vi.useRealTimers())

  it('ticks each whole second and finishes after the delay', async () => {
    const ticks: number[] = []
    let finished: boolean | null = null
    void countDown(3, { onTick: (remaining) => ticks.push(remaining), isCancelled: () => false }).then((result) => (finished = result))
    await vi.advanceTimersByTimeAsync(2999)
    expect(finished).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(finished).toBe(true)
    expect(ticks).toEqual([3, 2, 1])
  })

  it('stops as soon as it’s cancelled', async () => {
    const ticks: number[] = []
    const started = performance.now()
    const countingDown = countDown(3, { onTick: (remaining) => ticks.push(remaining), isCancelled: () => performance.now() - started >= 1200 })
    await vi.advanceTimersByTimeAsync(3000)
    expect(await countingDown).toBe(false)
    expect(ticks).toEqual([3, 2])
  })
})
