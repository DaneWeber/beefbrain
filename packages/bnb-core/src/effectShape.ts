/**
 * Finds effects that are missing their outer list brackets, such as
 * `[Lightning Reflexes, level: 1, [combat.saves.reflex, 2]]`, which should be
 * `[[combat.saves.reflex, 2]]`. The engine reads each entry of an effects list
 * as one effect and silently skips entries that are not arrays, so a bare
 * target path string means the effect is never applied.
 */

/** @public */
export interface MisshapedEffect {
  /** Path from the document root to the effects list, for locating it in YAML. */
  path: (string | number)[]
  /** Name of the feat, trait or item the effects list belongs to. */
  owner: string
  /** The bare string that looks like a target path. */
  target: string
}

const TARGET_PATH_PATTERN = /^[a-z_][\w-]*(\.(\*|#?[\w-]+))+(\[\d+\])?$/i

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * True for a plain string written like an effect target path: words joined by
 * dots, with no spaces (`combat.saves.reflex`, `"combat.attack.melee.longsword[0]"`),
 * including selector segments (`"combat.attack.*.#sickle[0]"`).
 * @public
 */
export function looksLikeTargetPath(value: unknown): value is string {
  return typeof value === 'string' && TARGET_PATH_PATTERN.test(value)
}

function check(
  found: MisshapedEffect[],
  effects: unknown,
  path: (string | number)[],
  owner: unknown,
): void {
  if (!Array.isArray(effects)) return
  const target = effects.find(looksLikeTargetPath)
  if (target !== undefined) {
    found.push({ path, owner: String(owner), target })
  }
}

/**
 * Scans feats (`[name, source, effects]`), trait lists (`[name, effects]`) and
 * inventory items (effects after the five head fields) for effects lists that
 * hold a bare target path string instead of an effect array.
 * @public
 */
export function findMisshapedEffects(data: unknown): MisshapedEffect[] {
  const found: MisshapedEffect[] = []
  if (!isPlainObject(data) || !isPlainObject(data.character)) return found
  const character = data.character

  if (isPlainObject(character.special)) {
    for (const [key, entries] of Object.entries(character.special)) {
      if (!Array.isArray(entries)) continue
      const effectsIndex = key === 'feats' ? 2 : 1
      entries.forEach((entry, i) => {
        if (!Array.isArray(entry)) return
        check(
          found,
          entry[effectsIndex],
          ['character', 'special', key, i, effectsIndex],
          entry[0],
        )
      })
    }
  }

  if (isPlainObject(character.inventory)) {
    for (const [key, items] of Object.entries(character.inventory)) {
      if (key.startsWith('_') || key === 'money' || !Array.isArray(items)) {
        continue
      }
      items.forEach((item, i) => {
        if (!Array.isArray(item)) return
        for (let j = 5; j < item.length; j++) {
          check(found, item[j], ['character', 'inventory', key, i, j], item[0])
        }
      })
    }
  }

  return found
}

/** @public */
export function formatMisshapedEffect(effect: MisshapedEffect): string {
  return (
    `${effect.owner}: "${effect.target}" looks like an effect target, but it is ` +
    'not inside its own brackets, so the effect is ignored. An effects list ' +
    `holds effect arrays: write [[${effect.target}, ...]], not [${effect.target}, ...].`
  )
}
