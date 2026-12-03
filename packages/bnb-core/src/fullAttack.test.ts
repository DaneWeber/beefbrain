import { describe, expect, it } from 'vitest'
import {
  findFullAttackMismatches,
  formatFullAttackMismatch,
} from './fullAttack'

function withMelee(melee: Record<string, unknown>) {
  return { character: { combat: { attack: { melee } } } }
}

describe('findFullAttackMismatches', () => {
  it('accepts a full attack that matches its attacks', () => {
    const data = withMelee({
      _: [16, { bab: 10, str: 6 }],
      bite: [16, '1d8+6', 'x2', { _: 16 }, { str: 6 }, ['natural']],
      claw: [14, '1d6+3', 'x2', { _: 16, secondary: -2 }, { str: 3 }],
      'full-attack': [
        ['bite', 16, '1d8+6', 'x2'],
        ['claw', '+14', '1d6+3', 'x2'],
        ['claw', 14, '1d6+3', 'x2'],
      ],
    })
    expect(findFullAttackMismatches(data)).toEqual([])
  })

  it('flags each field that differs from the named attack', () => {
    const data = withMelee({
      bite: [16, '1d8+6', 'x2'],
      claw: [14, '1d6+3', 'x2'],
      'full-attack': [
        ['bite', 13, '1d8+6', 'x2'],
        ['claw', 8, '1d6+4', 'x2'],
      ],
    })
    expect(findFullAttackMismatches(data)).toEqual([
      {
        path: ['character', 'combat', 'attack', 'melee', 'full-attack', 0, 1],
        group: 'melee',
        attack: 'bite',
        field: 'bonus',
        expected: '16',
        actual: '13',
      },
      {
        path: ['character', 'combat', 'attack', 'melee', 'full-attack', 1, 1],
        group: 'melee',
        attack: 'claw',
        field: 'bonus',
        expected: '14',
        actual: '8',
      },
      {
        path: ['character', 'combat', 'attack', 'melee', 'full-attack', 1, 2],
        group: 'melee',
        attack: 'claw',
        field: 'damage',
        expected: '1d6+3',
        actual: '1d6+4',
      },
    ])
  })

  it('compares iterative bonuses', () => {
    const data = withMelee({
      rapier: [[16, 11], '1d6+2', '18-20/x2'],
      'full-attack': [['rapier', [16, 6], '1d6+2']],
    })
    expect(findFullAttackMismatches(data)).toMatchObject([
      { attack: 'rapier', expected: '16/11', actual: '16/6' },
    ])
  })

  it('skips entries naming no attack, text routines and named routines', () => {
    expect(
      findFullAttackMismatches(
        withMelee({
          bite: [16, '1d8+6', 'x2'],
          'full-attack': [['tail-slap', 9, '1d8+3']],
        }),
      ),
    ).toEqual([])
    expect(
      findFullAttackMismatches(
        withMelee({ 'full-attack': 'Rapier+16/+11, Bite+13' }),
      ),
    ).toEqual([])
    expect(
      findFullAttackMismatches({
        character: {
          combat: { attack: { 'full-attack': { main: { main: '+10/+5' } } } },
        },
      }),
    ).toEqual([])
    expect(findFullAttackMismatches(null)).toEqual([])
  })

  it('formats a mismatch', () => {
    expect(
      formatFullAttackMismatch({
        path: [],
        group: 'melee',
        attack: 'claw',
        field: 'bonus',
        expected: '14',
        actual: '8',
      }),
    ).toBe('melee full-attack: claw bonus is 8, but the claw attack has 14.')
  })
})
