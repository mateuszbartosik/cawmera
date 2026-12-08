import { desktopCapturer } from 'electron'

/** Hands Chromium the one source armed right before getDisplayMedia(), so there is no system picker. */
export function handleDisplayMediaRequests(target: Electron.Session): (sourceId: unknown) => boolean {
  let armedSourceId: string | null = null
  target.setDisplayMediaRequestHandler(
    (_request, callback) => {
      const id = armedSourceId
      armedSourceId = null
      if (!id) {
        callback({})
        return
      }
      // Ask only for the armed kind: when window enumeration fails, a combined query returns
      // nothing at all, and the capture would fail with "Invalid capture constraints".
      const type = id.startsWith('screen:') ? 'screen' : 'window'
      desktopCapturer
        .getSources({ types: [type], thumbnailSize: { width: 0, height: 0 } })
        .then((sources) => {
          const source = sources.find((candidate) => candidate.id === id)
          callback(source ? { video: source } : {})
        })
        .catch(() => callback({}))
    },
    { useSystemPicker: false }
  )
  return (sourceId) => {
    if (typeof sourceId !== 'string' || !/^(screen|window):/.test(sourceId)) return false
    armedSourceId = sourceId
    return true
  }
}
