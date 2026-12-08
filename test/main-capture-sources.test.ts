import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  getSources: vi.fn(),
  getAllDisplays: vi.fn()
}))

vi.mock('electron', () => ({
  desktopCapturer: { getSources: electron.getSources },
  screen: { getAllDisplays: electron.getAllDisplays }
}))

const { listCaptureSources } = await import('../src/main/capture-sources')

const image = (empty: boolean, dataUrl = 'data:image/png;base64,AAAA') => ({ isEmpty: () => empty, toDataURL: () => dataUrl })
const source = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  thumbnail: image(false),
  appIcon: null,
  display_id: '',
  ...extra
})
const display = (id: number, scaleFactor: number) => ({ id, scaleFactor }) as Electron.Display
const fallbackDisplay = display(99, 1.25)

const listing = { thumbnailSize: { width: 480, height: 300 }, withIcons: true, excludeId: null, fallbackDisplay }

const answerWith = (screens: unknown[] | Error, windows: unknown[] | Error) =>
  electron.getSources.mockImplementation(async ({ types }: { types: string[] }) => {
    const answer = types[0] === 'screen' ? screens : windows
    if (answer instanceof Error) throw answer
    return answer
  })

describe('listing the capture sources', () => {
  beforeEach(() => {
    electron.getSources.mockReset()
    electron.getAllDisplays.mockReset()
    electron.getAllDisplays.mockReturnValue([])
  })

  it('takes no thumbnails when asked for none, and keeps minimized windows', async () => {
    answerWith([], [source('window:42:0', 'Notes', { thumbnail: image(true) })])
    const sources = await listCaptureSources({ thumbnailSize: { width: 0, height: 0 }, withIcons: false, excludeId: null, fallbackDisplay })
    expect(electron.getSources).toHaveBeenCalledWith({ types: ['window'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false })
    expect(sources.map((listed) => [listed.id, listed.thumbnail])).toEqual([['window:42:0', '']])
  })

  it('drops windows without a thumbnail when thumbnails were asked for', async () => {
    answerWith([], [source('window:1:0', 'Minimized', { thumbnail: image(true) }), source('window:2:0', 'Notes')])
    const sources = await listCaptureSources(listing)
    expect(electron.getSources).toHaveBeenCalledWith({ types: ['window'], thumbnailSize: { width: 480, height: 300 }, fetchWindowIcons: true })
    expect(sources.map((listed) => listed.id)).toEqual(['window:2:0'])
  })

  it('leaves out the excluded id and nameless sources, and gives each screen its display’s scaling', async () => {
    electron.getAllDisplays.mockReturnValue([display(7, 2), display(8, 1.5)])
    answerWith(
      [source('screen:0:0', 'Screen 1', { display_id: '8' }), source('screen:1:0', 'Screen 2', { display_id: '7' })],
      [source('window:1:0', 'Cawmera'), source('window:2:0', '   '), source('window:3:0', 'Notes')]
    )
    const sources = await listCaptureSources({ ...listing, excludeId: 'window:1:0' })
    expect(sources.map((listed) => [listed.id, listed.kind, listed.scaleFactor, listed.displayId])).toEqual([
      ['screen:0:0', 'screen', 1.5, '8'],
      ['screen:1:0', 'screen', 2, '7'],
      ['window:3:0', 'window', 1.25, null]
    ])
  })

  it('still lists screens when listing windows fails', async () => {
    answerWith([source('screen:0:0', 'Screen 1')], new Error('timed out'))
    const sources = await listCaptureSources(listing)
    expect(sources.map((listed) => listed.id)).toEqual(['screen:0:0'])
  })
})
