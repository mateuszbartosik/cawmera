import { StringDecoder } from 'node:string_decoder'

export function createLineReader(onLine: (line: string) => void): { push(chunk: Buffer): void; end(): void } {
  const decoder = new StringDecoder('utf8')
  let pending = ''

  const emit = (line: string): void => {
    const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line
    if (trimmed.length > 0) onLine(trimmed)
  }

  return {
    push(chunk) {
      pending += decoder.write(chunk)
      let newline = pending.indexOf('\n')
      while (newline !== -1) {
        emit(pending.slice(0, newline))
        pending = pending.slice(newline + 1)
        newline = pending.indexOf('\n')
      }
    },
    end() {
      pending += decoder.end()
      emit(pending)
      pending = ''
    }
  }
}
