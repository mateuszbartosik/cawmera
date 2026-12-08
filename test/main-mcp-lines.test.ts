import { beforeEach, describe, expect, it } from 'vitest'
import { createLineReader } from '../src/main/mcp/lines'

describe('MCP line reader', () => {
  let lines: string[]
  let reader: ReturnType<typeof createLineReader>

  beforeEach(() => {
    lines = []
    reader = createLineReader((line) => lines.push(line))
  })

  it('gives each line once it ends, across chunks, without the \r', () => {
    reader.push(Buffer.from('{"a":1}\r\n{"b"'))
    reader.push(Buffer.from(':2}\n'))
    expect(lines).toEqual(['{"a":1}', '{"b":2}'])
  })

  it('keeps a character split between two chunks whole', () => {
    const bytes = Buffer.from('"D:\\\\Zrzuty ł"\n')
    const cut = bytes.indexOf(Buffer.from('ł')) + 1
    reader.push(bytes.subarray(0, cut))
    reader.push(bytes.subarray(cut))
    expect(lines).toEqual(['"D:\\\\Zrzuty ł"'])
  })

  it('skips blank lines and gives a last line that has no newline', () => {
    reader.push(Buffer.from('\n\n{"c":3}'))
    reader.end()
    expect(lines).toEqual(['{"c":3}'])
  })
})
