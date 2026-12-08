import { beforeEach, describe, expect, it, vi } from 'vitest'

const getSources = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({ desktopCapturer: { getSources } }))

const { handleDisplayMediaRequests } = await import('../src/main/display-media')

type Handler = (request: unknown, callback: (streams: object) => void) => void

function fakeSession() {
  let handler: Handler | null = null
  const target = {
    setDisplayMediaRequestHandler: (next: Handler) => {
      handler = next
    }
  } as unknown as Electron.Session
  const request = () =>
    new Promise<object>((resolve) => {
      handler?.({}, resolve)
    })
  return { target, request }
}

const armedSource = { id: 'window:42:0', name: 'Notes' }

describe('the display-media handler', () => {
  beforeEach(() => {
    getSources.mockReset()
    getSources.mockResolvedValue([armedSource])
  })

  it('arms only screen and window ids', () => {
    const arm = handleDisplayMediaRequests(fakeSession().target)
    expect([arm('window:42:0'), arm('screen:0:0'), arm('C:\\x'), arm(42)]).toEqual([true, true, false, false])
  })

  it('hands Chromium the armed source once, then nothing', async () => {
    const { target, request } = fakeSession()
    const arm = handleDisplayMediaRequests(target)
    arm('window:42:0')
    expect(await request()).toEqual({ video: armedSource })
    expect(await request()).toEqual({})
  })
})
