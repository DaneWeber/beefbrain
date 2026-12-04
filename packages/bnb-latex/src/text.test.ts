import { describe, it, expect } from 'vitest'
import { formatTitleKey, formatWeaponName } from './text'

describe('formatTitleKey', () => {
  it('keeps short words lowercase inside a title', () => {
    expect(formatTitleKey('bow-of-the-wintermoon')).toBe(
      'Bow of the Wintermoon',
    )
    expect(formatTitleKey('the-end')).toBe('The End')
  })

  it('keeps AC in capitals', () => {
    expect(formatTitleKey('ac-vs-incorporeal')).toBe('AC vs Incorporeal')
    expect(formatTitleKey('touch-ac')).toBe('Touch AC')
  })
})

describe('formatWeaponName', () => {
  it('reads a lone 1–5 as an enhancement bonus', () => {
    expect(formatWeaponName('sickle-1-solo')).toBe('Sickle +1 Solo')
    expect(formatWeaponName('holy-sling-1')).toBe('Holy Sling +1')
  })

  it('writes masterwork as MW', () => {
    expect(formatWeaponName('composite-longbow-mw')).toBe(
      'Composite Longbow MW',
    )
  })

  it('leaves larger numbers alone', () => {
    expect(formatWeaponName('javelins-10')).toBe('Javelins 10')
  })
})
