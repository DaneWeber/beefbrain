/**
 * Helpers for the numeric channels of a named weapon tuple:
 *
 *   [attack, damage, critical, {attack components}, {damage components},
 *    {critical components}?, [tags]?]
 *
 * The damage string's flat modifier is the sum of the damage components
 * (element 4). The critical string is derived from the critical components
 * (element 5) once they hold a `base`: `{base: 19-20/x2, improved-critical: x2}`
 * gives `17-20/x2`. See docs/bnb-core-item-feat-effects.md.
 */
import { sumStacked } from './bonusStacking'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** The flat modifier after the leading dice, e.g. `+5` in `1d8+5+1d6 cold`. */
const DAMAGE_MODIFIER = /(\d+d\d+(?:\+\d+d\d+[^+-]*)?)[+-]\d+/

/**
 * Writes `total` as the damage string's flat modifier: replacing the one there,
 * or, when there is none and the total isn't 0, adding it after the first dice
 * (`7d6 sonic` -> `7d6+2 sonic`). A string with no dice is left alone.
 */
export function spliceDamageTotal(damage: string, total: number): string {
  const sign = total >= 0 ? '+' : '-'
  const abs = Math.abs(total)
  if (DAMAGE_MODIFIER.test(damage)) {
    return damage.replace(DAMAGE_MODIFIER, `$1${sign}${abs}`)
  }
  if (total === 0) return damage
  return damage.replace(/\d+d\d+/, (dice) => `${dice}${sign}${abs}`)
}

/**
 * The damage component map (element 4). With `create`, a weapon that has none
 * gets an empty one, inserted before its tags. Null when element 4 holds
 * something that isn't a map or a tag list.
 */
export function weaponDamageMods(
  weapon: unknown[],
  create: boolean,
): Record<string, unknown> | null {
  const current = weapon[4]
  if (isPlainObject(current)) return current
  if (!create || (current !== undefined && !Array.isArray(current))) return null
  const mods: Record<string, unknown> = {}
  weapon.splice(4, 0, mods)
  return mods
}

/**
 * The critical component map (element 5), recognized by its `base` key. With
 * `create`, the weapon's current critical string becomes the base: of an empty
 * map already at element 5, or of a new one inserted before the tags.
 */
export function weaponCritMods(
  weapon: unknown[],
  create: boolean,
): Record<string, unknown> | null {
  const current = weapon[5]
  if (isPlainObject(current) && 'base' in current) return current
  if (!create || typeof weapon[2] !== 'string') return null
  if (isPlainObject(current)) {
    current.base = weapon[2]
    return current
  }
  if (current !== undefined && !Array.isArray(current)) return null
  if (!weaponDamageMods(weapon, true)) return null
  const mods: Record<string, unknown> = { base: weapon[2] }
  weapon.splice(5, 0, mods)
  return mods
}

/** A threat-range multiplier such as `x2` (Improved Critical, keen). */
const RANGE_MULTIPLIER = /^x(\d+)$/

/** True for a value a critical component may hold: `x2`, or a whole number. */
export function isCritComponentValue(value: unknown): boolean {
  return (
    (typeof value === 'number' && Number.isInteger(value)) ||
    (typeof value === 'string' && RANGE_MULTIPLIER.test(value))
  )
}

/** `19-20/x2`, `20/x3` or `x3`, with anything after the multiplier kept. */
const CRITICAL = /^\s*(?:(\d+)(?:-(\d+))?\/)?x(\d+)(.*)$/

/**
 * The critical string the components give. Threat-range multipliers don't
 * stack (two doublings make a double, not a quadruple), so only the largest
 * applies; whole numbers then widen the range by that many. Null when the
 * base can't be read.
 */
export function deriveCritical(mods: Record<string, unknown>): string | null {
  const base = mods.base
  if (typeof base !== 'string') return null
  const match = base.match(CRITICAL)
  if (!match) return null

  const high = match[2] ? Number(match[2]) : match[1] ? Number(match[1]) : 20
  const low = match[1] ? Number(match[1]) : 20
  let multiplier = 1
  let extra = 0
  for (const [key, value] of Object.entries(mods)) {
    if (key === 'base' || key === 'note') continue
    if (typeof value === 'number') extra += value
    else if (typeof value === 'string') {
      const m = value.match(RANGE_MULTIPLIER)
      if (m) multiplier = Math.max(multiplier, Number(m[1]))
    }
  }
  const width = Math.max(1, (high - low + 1) * multiplier + extra)
  const newLow = Math.max(1, high - width + 1)
  const hadRange = match[1] !== undefined
  const range =
    newLow === high ? (hadRange ? `${high}/` : '') : `${newLow}-${high}/`
  return `${range}x${match[3]}${match[4]}`
}

/** Resums the damage components into the damage string; true if it changed. */
export function refreshWeaponDamage(weapon: unknown[]): boolean {
  const mods = weaponDamageMods(weapon, false)
  if (!mods || typeof weapon[1] !== 'string') return false
  const next = spliceDamageTotal(weapon[1], sumStacked(mods))
  if (next === weapon[1]) return false
  weapon[1] = next
  return true
}

/**
 * Rederives the critical string from the critical components. When only the
 * base is left (every modifier removed), the string returns to the base and
 * the map is taken away again. True if anything changed.
 */
export function refreshWeaponCritical(weapon: unknown[]): boolean {
  const mods = weaponCritMods(weapon, false)
  if (!mods) return false
  const modifiers = Object.keys(mods).filter((key) => key !== 'base')
  if (modifiers.length === 0) {
    weapon[2] = mods.base
    weapon.splice(5, 1)
    return true
  }
  const next = deriveCritical(mods)
  if (next === null || next === weapon[2]) return false
  weapon[2] = next
  return true
}
