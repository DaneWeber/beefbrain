import { describe, expect, it } from 'vitest'
import { deriveCritical, spliceDamageTotal } from './weaponTuple'

describe('spliceDamageTotal', () => {
  it('replaces the flat modifier after the leading dice', () => {
    expect(spliceDamageTotal('1d10+8+1d6 electricity', 10)).toBe(
      '1d10+10+1d6 electricity',
    )
    expect(spliceDamageTotal('1d6+4 NL', -1)).toBe('1d6-1 NL')
  })
  it('adds a modifier where there was none, unless it is 0', () => {
    expect(spliceDamageTotal('7d6 sonic', 2)).toBe('7d6+2 sonic')
    expect(spliceDamageTotal('2d6', 0)).toBe('2d6')
  })
})

describe('deriveCritical', () => {
  it('multiplies the threat range by the largest multiplier only', () => {
    expect(deriveCritical({ base: '19-20/x2', a: 'x2' })).toBe('17-20/x2')
    expect(deriveCritical({ base: '18-20/x2', a: 'x2', b: 'x2' })).toBe(
      '15-20/x2',
    )
  })
  it('handles a base with no threat range', () => {
    expect(deriveCritical({ base: 'x3', a: 'x2' })).toBe('19-20/x3')
    expect(deriveCritical({ base: 'x3' })).toBe('x3')
    expect(deriveCritical({ base: '20/x2', a: 'x2' })).toBe('19-20/x2')
  })
  it('widens the range by whole numbers after doubling', () => {
    expect(deriveCritical({ base: '19-20/x2', a: 'x2', b: 1 })).toBe('16-20/x2')
  })
  it('returns null for a base it cannot read', () => {
    expect(deriveCritical({ base: 'special', a: 'x2' })).toBeNull()
  })
})
