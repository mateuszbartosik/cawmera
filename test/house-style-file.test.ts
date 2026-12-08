import { describe, expect, it } from 'vitest'
import { houseStyleFromJson } from '@/app/house-style'

describe('houseStyleFromJson', () => {
  it('reads a house style file', () => {
    expect(houseStyleFromJson('{"glow":"#FF0000"}')?.glow).toBe('#FF0000')
  })

  it('refuses JSON that isn’t a house style', () => {
    expect(houseStyleFromJson('[]')).toBeNull()
    expect(houseStyleFromJson('{"a":1}')).toBeNull()
    expect(houseStyleFromJson('not json')).toBeNull()
  })
})
