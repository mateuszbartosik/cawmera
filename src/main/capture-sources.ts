import { desktopCapturer, screen } from 'electron'
import type { CaptureSource } from '../shared/types'

export interface SourceListing {
  thumbnailSize: { width: number; height: number }
  withIcons: boolean
  excludeId: string | null
  fallbackDisplay: Electron.Display
}

export async function listCaptureSources({ thumbnailSize, withIcons, excludeId, fallbackDisplay }: SourceListing): Promise<CaptureSource[]> {
  const withThumbnails = thumbnailSize.width > 0 || thumbnailSize.height > 0
  // Screens and windows are listed separately: when window enumeration fails or times out,
  // a combined call returns nothing at all, and screens must stay available.
  const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize }).catch(() => [])
  const windows = await desktopCapturer
    .getSources({ types: ['window'], thumbnailSize, fetchWindowIcons: withIcons })
    .then((list) => (withThumbnails ? list.filter((source) => !source.thumbnail.isEmpty()) : list)) // minimized windows can't be captured
    .catch(() => [])
  const sources = [...screens, ...windows]
  const displays = screen.getAllDisplays()
  return sources
    .filter((source) => source.id !== excludeId && source.name.trim() !== '')
    .map((source) => {
      const kind: CaptureSource['kind'] = source.id.startsWith('screen:') ? 'screen' : 'window'
      const display = kind === 'screen' ? displays.find((d) => String(d.id) === source.display_id) : undefined
      return {
        id: source.id,
        name: source.name,
        kind,
        thumbnail: source.thumbnail.isEmpty() ? '' : source.thumbnail.toDataURL(),
        appIcon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null,
        scaleFactor: (display ?? fallbackDisplay).scaleFactor,
        displayId: kind === 'screen' && source.display_id ? source.display_id : null
      }
    })
}
