/**
 * Checks full-attack lists against the attacks they name. A `full-attack`
 * list under `combat.attack.melee` or `combat.attack.ranged` is written by
 * hand, one `[name, bonus, damage, crit]` entry per attack:
 *
 *   bite: [16, 1d8+6, x2, ...]
 *   full-attack: [[bite, 16, 1d8+6, x2], ...]
 *
 * Nothing derives it from the attacks, so when an attack's numbers change
 * the list goes stale. An entry whose name is an attack in the same group is
 * compared with that attack's bonus, damage and crit. A routine can mean to
 * differ (Power Attack, say), so this is a warning, not a correction. Entries
 * that name no attack, and full attacks written as text, are not checked.
 */

/** @public */
export interface FullAttackMismatch {
  /** Path from the document root to the full-attack entry, for locating it in YAML. */
  path: (string | number)[]
  /** `melee` or `ranged`. */
  group: string
  /** The attack the entry names. */
  attack: string
  field: 'bonus' | 'damage' | 'crit'
  /** The attack's own value. */
  expected: string
  /** The value in the full-attack entry. */
  actual: string
}

const FIELDS = ['bonus', 'damage', 'crit'] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// `16`, `+16` and `'16'` are the same bonus; `[16, 11]` is `16/11`.
function normalize(value: unknown): string {
  const parts = Array.isArray(value) ? value : [value]
  return parts.map((part) => String(part).trim().replace(/^\+/, '')).join('/')
}

/** @public */
export function findFullAttackMismatches(data: unknown): FullAttackMismatch[] {
  const found: FullAttackMismatch[] = []
  if (!isPlainObject(data) || !isPlainObject(data.character)) return found
  const combat = data.character.combat
  if (!isPlainObject(combat) || !isPlainObject(combat.attack)) return found

  for (const group of ['melee', 'ranged']) {
    const attacks = combat.attack[group]
    if (!isPlainObject(attacks)) continue
    const routine = attacks['full-attack']
    if (!Array.isArray(routine)) continue

    routine.forEach((entry, index) => {
      if (!Array.isArray(entry)) return
      const name = String(entry[0])
      const attack = attacks[name]
      if (name === 'full-attack' || name.startsWith('_')) return
      if (!Array.isArray(attack)) return

      FIELDS.forEach((field, i) => {
        const actual = entry[i + 1]
        const expected = attack[i]
        if (actual === undefined || expected === undefined) return
        if (normalize(actual) === normalize(expected)) return
        found.push({
          path: [
            'character',
            'combat',
            'attack',
            group,
            'full-attack',
            index,
            i + 1,
          ],
          group,
          attack: name,
          field,
          expected: normalize(expected),
          actual: normalize(actual),
        })
      })
    })
  }

  return found
}

/** @public */
export function formatFullAttackMismatch(mismatch: FullAttackMismatch): string {
  return (
    `${mismatch.group} full-attack: ${mismatch.attack} ${mismatch.field} is ` +
    `${mismatch.actual}, but the ${mismatch.attack} attack has ${mismatch.expected}.`
  )
}
