import { describe, expect, it } from 'vitest'
import {
  findMisshapedEffects,
  formatMisshapedEffect,
  looksLikeTargetPath,
} from './effectShape'

describe('looksLikeTargetPath', () => {
  it.each([
    'combat.saves.reflex',
    'skills.use-magic-device',
    'combat.attack.melee.longsword[0]',
    'spells._.dc-modifiers',
    'combat.attack.*.#sickle[0]',
  ])('accepts %s', (value) => {
    expect(looksLikeTargetPath(value)).toBe(true)
  })

  it.each([
    'combat',
    '+4 vs. force effects',
    'Blind Fight: reroll concealment misses',
    '1.5',
    '0.5 lbs',
    2,
  ])('rejects %s', (value) => {
    expect(looksLikeTargetPath(value)).toBe(false)
  })
})

describe('findMisshapedEffects', () => {
  it('flags a feat whose effect is missing its outer brackets', () => {
    const data = {
      character: {
        special: {
          feats: [
            ['Lightning Reflexes', { level: 1 }, ['combat.saves.reflex', 2]],
            ['Iron Will', { level: 1 }, [['combat.saves.will', { iw: 2 }]]],
          ],
        },
      },
    }
    expect(findMisshapedEffects(data)).toEqual([
      {
        path: ['character', 'special', 'feats', 0, 2],
        owner: 'Lightning Reflexes',
        target: 'combat.saves.reflex',
      },
    ])
  })

  it('flags a trait whose effect is missing its outer brackets', () => {
    const data = {
      character: {
        special: {
          racial: [
            'Darkvision 120 ft',
            [
              'Force Resistant',
              ['combat.saves.force-resistant', '+4 vs. force effects'],
            ],
            ['Keen Senses', []],
          ],
          senses: ['Darkvision 120ft'],
        },
      },
    }
    expect(findMisshapedEffects(data)).toEqual([
      {
        path: ['character', 'special', 'racial', 1, 1],
        owner: 'Force Resistant',
        target: 'combat.saves.force-resistant',
      },
    ])
  })

  it('flags an item effect written without its outer brackets', () => {
    const data = {
      character: {
        inventory: {
          _on: ['equipped'],
          equipped: [
            [
              'Ring',
              1,
              'gear',
              '0 lbs',
              5,
              {},
              ['magic'],
              ['combat.defense.ac', { deflection: 1 }],
            ],
            [
              'Cloak',
              1,
              'gear',
              '1 lb',
              5,
              {},
              ['magic'],
              [['combat.saves.will', { cloak: 1 }]],
            ],
          ],
        },
      },
    }
    expect(findMisshapedEffects(data)).toEqual([
      {
        path: ['character', 'inventory', 'equipped', 0, 7],
        owner: 'Ring',
        target: 'combat.defense.ac',
      },
    ])
  })

  it('returns nothing for data without a character', () => {
    expect(findMisshapedEffects(null)).toEqual([])
    expect(findMisshapedEffects({})).toEqual([])
  })

  it('formats a message that shows the fix', () => {
    expect(
      formatMisshapedEffect({
        path: [],
        owner: 'Lightning Reflexes',
        target: 'combat.saves.reflex',
      }),
    ).toContain('[[combat.saves.reflex, ...]]')
  })
})
