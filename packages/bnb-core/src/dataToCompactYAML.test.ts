import { describe, it, expect } from 'vitest'
import { dataToCompactYAML } from './dataToCompactYAML'

describe('dataToCompactYAML', () => {
  it('keeps special.senses on one line, quoting a sense with a comma', () => {
    const yaml = dataToCompactYAML({
      character: {
        special: {
          senses: ['Scent (30ft, 60ft downwind)', 'Low-light Vision'],
          languages: ['Common', 'Elven'],
        },
      },
    })
    expect(yaml).toContain(
      '    senses: ["Scent (30ft, 60ft downwind)", Low-light Vision]\n',
    )
    // Languages stay a block list, one to a line, as the data writes them.
    expect(yaml).toContain('    languages:\n      - Common\n      - Elven\n')
  })

  it('writes special abilities one per line, even when grouped by source', () => {
    const yaml = dataToCompactYAML({
      character: {
        special: {
          feats: [['Alertness', [['skills.listen', { alertness: 2 }]]]],
          'class-abilities': {
            rogue: [
              'Sneak Attack +5d6',
              ['Evasion', [['combat.saves.reflex', { note: 'no damage' }]]],
            ],
          },
          domains: { good: '+1 Caster Level (Good)', trickery: 'Bluff' },
        },
      },
    })
    expect(yaml).toContain(
      '    feats:\n      - [Alertness, [[skills.listen, alertness: 2]]]\n',
    )
    expect(yaml).toContain(
      '    class-abilities:\n      rogue:\n        - Sneak Attack +5d6\n        - [Evasion, [[combat.saves.reflex, note: no damage]]]\n',
    )
    expect(yaml).toContain(
      '    domains:\n      good: +1 Caster Level (Good)\n      trickery: Bluff\n',
    )
  })
})
