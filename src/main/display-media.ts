import { desktopCapturer } from 'electron'

export function handleDisplayMediaRequests(target: Electron.Session): (sourceId: unknown) => boolean {
  let armedSourceId: string | null = null
  target.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      const id = armedSourceId
      armedSourceId = null
      const source = id ? await findArmedSource(id) : undefined
      callback(source ? { video: source } : null)
    },
    { useSystemPicker: false }
  )
  return (sourceId) => {
    if (typeof sourceId !== 'string' || !/^(screen|window):/.test(sourceId)) return false
    armedSourceId = sourceId
    return true
  }
}

async function findArmedSource(id: string): Promise<Electron.DesktopCapturerSource | undefined> {
  // Ask only for the armed kind: when window enumeration fails, a combined query returns
  // nothing at all, and the capture would fail with "Invalid capture constraints".
  const type = id.startsWith('screen:') ? 'screen' : 'window'
  try {
    const sources = await desktopCapturer.getSources({ types: [type], thumbnailSize: { width: 0, height: 0 } })
    return sources.find((candidate) => candidate.id === id)
  } catch {
    return undefined
  }
}
