import { describe, it, expect } from 'vitest'
import { formatSkillPointMismatch, getSkillPointMismatch } from './skillPoints'

/**
 * Points and ranks are NOT the same currency: a rank costs one point in a
 * class skill and two in a cross-class skill. When a skill's ranks carry a
 * per-class breakdown (`ranks: [2, {dragon: 4}]`), the breakdown values are
 * the points spent and are what gets compared against `_points`. A bare rank
 * count is assumed to have been bought at one point per rank.
 */

const withSkills = (skills: Record<string, unknown>) => ({
  character: { skills },
})

describe('formatSkillPointMismatch', () => {
  it('names both the distributed and the available totals', () => {
    expect(
      formatSkillPointMismatch({
        fieldName: '_points',
        available: 12,
        distributed: 10,
      }),
    ).toBe(
      'Distributed skill points (10) do not match available skill points (12).',
    )
  })
})

describe('getSkillPointMismatch', () => {
  it('reports the mismatch when ranks fall short of available points', () => {
    expect(
      getSkillPointMismatch(
        withSkills({
          _points: [12, { fighter: 8, human: 4 }],
          climb: [2, { str: 2, ranks: 4 }],
          jump: [4, { str: 2, ranks: 2 }],
        }),
      ),
    ).toEqual({ fieldName: '_points', available: 12, distributed: 6 })
  })

  it('reports the mismatch when ranks exceed available points', () => {
    expect(
      getSkillPointMismatch(
        withSkills({
          _points: [4, { fighter: 4 }],
          climb: [2, { str: 2, ranks: 6 }],
        }),
      ),
    ).toEqual({ fieldName: '_points', available: 4, distributed: 6 })
  })

  it('stays silent when every rank was bought at one point each', () => {
    // All-class-skill purchases are the one case where points and rank totals
    // legitimately coincide, so this is the narrow case the current rule fits.
    expect(
      getSkillPointMismatch(
        withSkills({
          _points: [6, { fighter: 6 }],
          climb: [2, { str: 2, ranks: 4 }],
          jump: [4, { str: 2, ranks: 2 }],
        }),
      ),
    ).toBeUndefined()
  })

  it('sums the per-class points, not the rank total, from a [total, {by-class}] pair', () => {
    expect(
      getSkillPointMismatch(
        withSkills({
          _points: [12, { dragon: 10, 'psionic-fist': 2 }],
          spot: [15, { wis: 3, ranks: [10, { dragon: 8, 'psionic-fist': 3 }] }],
        }),
      ),
    ).toEqual({ fieldName: '_points', available: 12, distributed: 11 })
  })

  it('falls back to the rank total when the breakdown has no numbers', () => {
    expect(
      getSkillPointMismatch(
        withSkills({
          _points: [12, { dragon: 12 }],
          spot: [15, { wis: 3, ranks: [10, {}] }],
        }),
      ),
    ).toEqual({ fieldName: '_points', available: 12, distributed: 10 })
  })

  it('skips underscore-prefixed entries when summing ranks', () => {
    expect(
      getSkillPointMismatch(
        withSkills({
          _points: [3, { fighter: 3 }],
          _ranks: [99, { ranks: 99 }],
          climb: [2, { str: 2, ranks: 1 }],
        }),
      ),
    ).toEqual({ fieldName: '_points', available: 3, distributed: 1 })
  })

  it.each([
    ['a skill that is not an array', { bluff: 'cha: -2' }],
    ['a single-element skill array', { bluff: [-2] }],
    ['components that are not a map', { bluff: [-2, ['cha']] }],
    ['components with no ranks', { bluff: [-2, { cha: -2 }] }],
    [
      'ranks that are neither number nor numeric array',
      { bluff: [-2, { ranks: 'two' }] },
    ],
    [
      'ranks given as an array of non-numbers',
      { bluff: [-2, { ranks: ['two'] }] },
    ],
  ])('counts zero ranks for %s', (_label, skill) => {
    expect(
      getSkillPointMismatch(
        withSkills({ _points: [2, { fighter: 2 }], ...skill }),
      ),
    ).toEqual({ fieldName: '_points', available: 2, distributed: 0 })
  })

  it.each([
    ['null data', null],
    ['a non-object', 'character'],
    ['an array', [{ character: {} }]],
    ['data without a character', { creature: {} }],
    ['a non-object character', { character: 'fighter' }],
    ['an array character', { character: [] }],
    ['a character without skills', { character: { abilities: {} } }],
    ['non-object skills', { character: { skills: 'none' } }],
    ['array skills', { character: { skills: [] } }],
    ['skills without _points', withSkills({ climb: [2, { ranks: 2 }] })],
    ['a non-array _points', withSkills({ _points: 12 })],
    ['a _points whose total is not a number', withSkills({ _points: ['12'] })],
  ])('returns undefined for %s', (_label, data) => {
    expect(getSkillPointMismatch(data)).toBeUndefined()
  })
})

describe('getSkillPointMismatch cross-class pricing', () => {
  it('accepts a cross-class rank bought at two points', () => {
    // 4 points buying 2 ranks of cross-class bluff is correct bookkeeping.
    expect(
      getSkillPointMismatch(
        withSkills({
          _points: [4, { dragon: 4 }],
          bluff: [3, { cha: 1, ranks: [2, { dragon: 4 }] }],
        }),
      ),
    ).toBeUndefined()
  })

  it('reconciles a mix of class and cross-class purchases', () => {
    // 8 class ranks (8 points) + 2 cross-class ranks (4 points) = 12 points.
    expect(
      getSkillPointMismatch(
        withSkills({
          _points: [12, { dragon: 12 }],
          climb: [14, { str: 6, ranks: [8, { dragon: 8 }] }],
          bluff: [3, { cha: 1, ranks: [2, { dragon: 4 }] }],
        }),
      ),
    ).toBeUndefined()
  })

  it('reports overspending that the rank total alone would hide', () => {
    // Rank totals sum to 10 (under budget), but 2 cross-class ranks cost 4,
    // so 14 points were spent against 12 available.
    expect(
      getSkillPointMismatch(
        withSkills({
          _points: [12, { dragon: 12 }],
          climb: [14, { str: 6, ranks: [8, { dragon: 10 }] }],
          bluff: [3, { cha: 1, ranks: [2, { dragon: 4 }] }],
        }),
      ),
    ).toEqual({ fieldName: '_points', available: 12, distributed: 14 })
  })

  it('cannot attribute a mismatch to a class, though _points is tracked per class', () => {
    // Known limitation: the reported shape carries only two scalars, so the
    // per-class detail that could name the class that is off is discarded.
    const mismatch = getSkillPointMismatch(
      withSkills({
        _points: [51, { cleric: 36, 'mystic-theurge': 15 }],
        concentration: [
          17,
          { con: 2, ranks: [15, { cleric: 12, 'mystic-theurge': 3 }] },
        ],
      }),
    )

    expect(mismatch).toEqual({
      fieldName: '_points',
      available: 51,
      distributed: 15,
    })
    expect(mismatch).not.toHaveProperty('byClass')
  })
})
