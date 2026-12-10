import { beforeEach, describe, expect, it, vi } from 'vitest'

const getSources = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({ desktopCapturer: { getSources } }))

const { handleDisplayMediaRequests } = await import('../src/main/display-media')

type Handler = (request: unknown, callback: (streams: object | null) => void) => void

function fakeSession() {
  let handler: Handler | null = null
  const target = {
    setDisplayMediaRequestHandler: (next: Handler) => {
      handler = next
    }
  } as unknown as Electron.Session
  const request = () =>
    new Promise<object | null>((resolve) => {
      handler?.({}, resolve)
    })
  const requestCountingAnswers = async () => {
    const answers: (object | null)[] = []
    handler?.({}, (streams) => answers.push(streams))
    await new Promise((resolve) => setTimeout(resolve, 20))
    return answers
  }
  return { target, request, requestCountingAnswers }
}

const armedSource = { id: 'window:42:0', name: 'Notes' }

describe('the display-media handler', () => {
  beforeEach(() => {
    getSources.mockReset()
    getSources.mockResolvedValue([armedSource])
  })

  it('arms only screen and window ids', () => {
    const { armById } = handleDisplayMediaRequests(fakeSession().target)
    expect([armById('window:42:0'), armById('screen:0:0'), armById('C:\\x'), armById(42)]).toEqual([true, true, false, false])
  })

  it('hands Chromium the armed source once, then nothing', async () => {
    const { target, request } = fakeSession()
    handleDisplayMediaRequests(target).armById('window:42:0')
    expect(await request()).toEqual({ video: armedSource })
    expect(await request()).toBeNull()
  })

  it('denies an id that is not among the sources', async () => {
    const { target, request } = fakeSession()
    handleDisplayMediaRequests(target).armById('window:99:0')
    expect(await request()).toBeNull()
  })

  it('answers exactly once when listing the sources fails', async () => {
    getSources.mockRejectedValue(new Error('enumeration failed'))
    const { target, requestCountingAnswers } = fakeSession()
    handleDisplayMediaRequests(target).armById('window:42:0')
    expect(await requestCountingAnswers()).toEqual([null])
  })

  it('hands Chromium a source main has just listed as it is, once, without listing again', async () => {
    const { target, request } = fakeSession()
    handleDisplayMediaRequests(target).armListed({ id: 'window:7:0', name: 'Paint' })
    expect(await request()).toEqual({ video: { id: 'window:7:0', name: 'Paint' } })
    expect(await request()).toBeNull()
    expect(getSources).not.toHaveBeenCalled()
  })
})
