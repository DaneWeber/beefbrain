import { splitItem } from './itemTuple'
import { sumValues } from './updateCalculatedFields'
import {
  isCritComponentValue,
  refreshWeaponCritical,
  refreshWeaponDamage,
  weaponCritMods,
  weaponDamageMods,
} from './weaponTuple'

/**
 * Thrown when an effect's target path resolves to something the engine
 * doesn't know how to apply a bonus/note to. See docs/bnb-core-item-feat-effects.md.
 * @public
 */
export class EffectTargetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EffectTargetError'
  }
}

type EffectBonus = Record<string, number | string>

interface ParsedEffect {
  path: string
  bonus?: EffectBonus
  append?: unknown[]
  note?: string
}

const MANAGED_LIST_TARGETS = new Set(['spells._.dc-modifiers'])

/**
 * Optional sections a note-only effect may create when the character doesn't
 * have one yet, so a feat can write `combat.attack.options.flyby-attack`
 * without the YAML first declaring an empty `options: {}`. Limited to these,
 * so a mistyped path anywhere else still fails.
 */
const CREATABLE_SECTIONS = new Set(['combat.attack.options'])
const MANUAL_LIST_SOURCE = 'manual'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Parses one positional effect entry: [path], [path, bonusDict], [path, note],
 * or [path, bonusDict, note]. Returns null if `raw` isn't a well-formed effect.
 */
function parseEffect(raw: unknown): ParsedEffect | null {
  if (!Array.isArray(raw) || raw.length === 0 || typeof raw[0] !== 'string') {
    return null
  }
  const path = raw[0]
  let bonus: EffectBonus | undefined
  let note: string | undefined
  let idx = 1

  if (isPlainObject(raw[idx])) {
    bonus = raw[idx] as EffectBonus
    idx++
  } else if (Array.isArray(raw[idx])) {
    const append = raw[idx] as unknown[]
    return { path, append }
  } else if (typeof raw[idx] === 'string') {
    note = raw[idx]
    idx++
  }

  if (note === undefined && typeof raw[idx] === 'string') {
    note = raw[idx]
  }

  return {
    path,
    ...(bonus !== undefined ? { bonus } : {}),
    ...(note !== undefined ? { note } : {}),
  }
}

function parseTargetPath(path: string): {
  segments: string[]
  bracketIndex?: number
} {
  const match = path.match(/^(.+)\[(\d+)\]$/)
  if (match) {
    return { segments: match[1]!.split('.'), bracketIndex: Number(match[2]) }
  }
  return { segments: path.split('.') }
}

/**
 * A path segment that picks several keys instead of one: `*` is every key at
 * that level (except `_`-prefixed ones), and `#tag` is every key whose value
 * ends with a tag list containing `tag`, as a named weapon does
 * (`[20, 1d6+6, x2, {...}, {...}, [sickle, two-weapon]]`).
 */
function isSelectorSegment(segment: string): boolean {
  return segment === '*' || (segment.startsWith('#') && segment.length > 1)
}

function trailingTags(value: unknown): unknown[] {
  if (!Array.isArray(value)) return []
  const last: unknown = value[value.length - 1]
  return Array.isArray(last) ? last : []
}

function matchesSegment(segment: string, key: string, value: unknown): boolean {
  if (key.startsWith('_')) return false
  if (segment === '*') return true
  return trailingTags(value).includes(segment.slice(1))
}

/**
 * Expands a target path with selector segments (`*`, `#tag`) into the concrete
 * paths it currently matches, keeping any bracket suffix:
 * `combat.attack.*.#sickle[0]` -> `combat.attack.melee.sickle-1-solo[0]`, ...
 * A path with no selector is returned as is; a selector that matches nothing
 * expands to no paths, so its effect applies nowhere.
 */
function expandTargetPath(
  character: Record<string, unknown>,
  path: string,
): string[] {
  const { segments, bracketIndex } = parseTargetPath(path)
  if (!segments.some(isSelectorSegment)) return [path]

  let matches: { node: unknown; keys: string[] }[] = [
    { node: character, keys: [] },
  ]
  for (const segment of segments) {
    const next: typeof matches = []
    for (const { node, keys } of matches) {
      if (!isPlainObject(node)) continue
      if (!isSelectorSegment(segment)) {
        if (segment in node) {
          next.push({ node: node[segment], keys: [...keys, segment] })
        }
        continue
      }
      for (const [key, value] of Object.entries(node)) {
        if (matchesSegment(segment, key, value)) {
          next.push({ node: value, keys: [...keys, key] })
        }
      }
    }
    matches = next
  }

  const bracket = bracketIndex === undefined ? '' : `[${bracketIndex}]`
  return matches.map(({ keys }) => keys.join('.') + bracket)
}

function expandEffects(
  character: Record<string, unknown>,
  effects: ParsedEffect[],
): ParsedEffect[] {
  return effects.flatMap((effect) =>
    expandTargetPath(character, effect.path).map((path) =>
      path === effect.path ? effect : { ...effect, path },
    ),
  )
}

function resolveContainer(
  character: Record<string, unknown>,
  segments: string[],
): unknown {
  let current: unknown = character
  for (const segment of segments) {
    if (!isPlainObject(current)) return undefined
    current = current[segment]
  }
  return current
}

function resolveParent(
  character: Record<string, unknown>,
  segments: string[],
): { parent: Record<string, unknown>; key: string } | null {
  if (segments.length === 0) return null
  const key = segments[segments.length - 1]!
  const parent = resolveContainer(character, segments.slice(0, -1))
  if (!isPlainObject(parent)) return null
  return { parent, key }
}

/** A [total, {mods}, ...] style tuple where mods (element 1) is a plain object. */
function getModsTuple(
  value: unknown,
): { total: number; mods: Record<string, unknown> } | null {
  if (!Array.isArray(value) || value.length < 2) return null
  if (typeof value[0] !== 'number') return null
  if (!isPlainObject(value[1])) return null
  return { total: value[0], mods: value[1] as Record<string, unknown> }
}

/** A named weapon tuple: [total, damageString, criticalString, {atkMods}, ...]. */
function isNamedWeaponTuple(value: unknown): value is unknown[] {
  return (
    Array.isArray(value) &&
    value.length >= 4 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'string'
  )
}

/** Merges bonus/note into mods, returns true if anything actually changed. */
function mergeIntoMods(
  mods: Record<string, unknown>,
  bonus: EffectBonus | undefined,
  note: string | undefined,
): boolean {
  let changed = false
  if (bonus) {
    for (const [key, value] of Object.entries(bonus)) {
      if (mods[key] !== value) {
        mods[key] = value
        changed = true
      }
    }
  }
  if (note !== undefined && mods.note !== note) {
    mods.note = note
    changed = true
  }
  return changed
}

function pushTagIfMissing(tags: unknown[], note: string): boolean {
  if (tags.includes(note)) return false
  tags.push(note)
  return true
}

/**
 * Applies a note-only effect (no bonus dict). No bracket is needed: the target
 * shape tells the engine where the note goes.
 *   - undefined            -> create a fresh [note] tag list.
 *   - a flat tag list      -> push the note onto it (combat.defense.special).
 *   - [total, {mods}, [tags]] -> push the note onto the trailing tags array
 *     (combat.attack.melee._), since a note carries no ambiguity about which
 *     "channel" it belongs to.
 *   - a plain [total, {mods}] with no trailing array -> fall back to a `note`
 *     key inside mods (rare; most targets with a note have a dedicated array).
 */
function applyNoteOnly(
  parent: Record<string, unknown>,
  key: string,
  path: string,
  note: string,
): boolean {
  const existing = parent[key]

  if (existing === undefined) {
    parent[key] = [note]
    return true
  }

  if (!Array.isArray(existing)) {
    throw new EffectTargetError(
      `Effect target "${path}" does not resolve to a value this engine can attach a note to.`,
    )
  }

  if (typeof existing[0] !== 'number') {
    // Already a flat tag list, e.g. combat.defense.special: [blind-fight].
    return pushTagIfMissing(existing, note)
  }

  const last = existing[existing.length - 1]
  if (Array.isArray(last)) {
    return pushTagIfMissing(last, note)
  }

  const tuple = getModsTuple(existing)
  if (!tuple) {
    throw new EffectTargetError(
      `Effect target "${path}" does not resolve to a value this engine can attach a note to.`,
    )
  }
  return mergeIntoMods(tuple.mods, undefined, note)
}

function cloneListEntry(entry: unknown[]): unknown[] {
  return JSON.parse(JSON.stringify(entry)) as unknown[]
}

function listEntrySource(entry: unknown): string | null {
  return Array.isArray(entry) && typeof entry[1] === 'string' ? entry[1] : null
}

function appendEffectsByPath(
  effects: ParsedEffect[],
): Map<string, unknown[][]> {
  const byPath = new Map<string, unknown[][]>()
  for (const effect of effects) {
    if (!effect.append) continue
    const entries = byPath.get(effect.path) ?? []
    if (
      !entries.some(
        (entry) => JSON.stringify(entry) === JSON.stringify(effect.append),
      )
    ) {
      entries.push(effect.append)
    }
    byPath.set(effect.path, entries)
  }
  return byPath
}

/**
 * List-valued effect targets are derived snapshots. Entries with source
 * "manual" (and non-tuple entries) are preserved; all other entries are
 * reconciled to the currently active effects. This makes equip/unequip,
 * feature removal, changed values, and repeated recalculation deterministic.
 */
function reconcileListEffects(
  character: Record<string, unknown>,
  allEffects: ParsedEffect[],
  activeEffects: ParsedEffect[],
): boolean {
  const declaredByPath = appendEffectsByPath(allEffects)
  const activeByPath = appendEffectsByPath(activeEffects)
  const paths = new Set([...MANAGED_LIST_TARGETS, ...declaredByPath.keys()])
  let changed = false

  for (const path of paths) {
    const { segments, bracketIndex } = parseTargetPath(path)
    if (bracketIndex !== undefined) {
      throw new EffectTargetError(
        `List effect target "${path}" cannot select an array channel.`,
      )
    }
    const resolved = resolveParent(character, segments)
    if (!resolved) {
      if ((activeByPath.get(path)?.length ?? 0) > 0) {
        throw new EffectTargetError(
          `Effect target "${path}" does not resolve to a known location.`,
        )
      }
      continue
    }

    const { parent, key } = resolved
    const existing = parent[key]
    if (existing !== undefined && !Array.isArray(existing)) {
      throw new EffectTargetError(
        `Effect target "${path}" does not resolve to a list.`,
      )
    }

    const existingEntries: unknown[] = Array.isArray(existing) ? existing : []
    const preserved = existingEntries.filter((entry) => {
      const source = listEntrySource(entry)
      return source === null || source === MANUAL_LIST_SOURCE
    })
    const active = (activeByPath.get(path) ?? []).map(cloneListEntry)
    const next = [...preserved, ...active]
    if (JSON.stringify(existingEntries) !== JSON.stringify(next)) {
      parent[key] = next
      changed = true
    }
  }

  return changed
}

function applyWithoutBracket(
  parent: Record<string, unknown>,
  key: string,
  path: string,
  effect: ParsedEffect,
): boolean {
  const existing = parent[key]

  if (effect.bonus) {
    const tuple = getModsTuple(existing)
    if (!tuple) {
      throw new EffectTargetError(
        `Effect target "${path}" does not resolve to a [total, {components}] value.`,
      )
    }

    const modsChanged = mergeIntoMods(tuple.mods, effect.bonus, effect.note)
    if (!modsChanged) return false
    parent[key] = [sumValues(tuple.mods), tuple.mods]
    return true
  }

  if (effect.note === undefined) {
    // `[combat.attack.options.distracting-attack]` lists an entry by name
    // alone, with no notes.
    const { segments } = parseTargetPath(path)
    if (
      parent[key] === undefined &&
      CREATABLE_SECTIONS.has(segments.slice(0, -1).join('.'))
    ) {
      parent[key] = []
      return true
    }
    return false
  }
  return applyNoteOnly(parent, key, path, effect.note)
}

/**
 * A bracket is only meaningful on a named weapon, to pick which numeric
 * channel (attack/damage/critical) an effect targets — everything else
 * (including note-only tag pushes) is resolved without one; see
 * applyNoteOnly.
 */
function applyWithBracket(
  parent: Record<string, unknown>,
  key: string,
  bracketIndex: number,
  path: string,
  effect: ParsedEffect,
): boolean {
  const existing = parent[key]

  if (!isNamedWeaponTuple(existing)) {
    throw new EffectTargetError(
      `Effect target "${path}[${bracketIndex}]": a bracket is only valid on a named weapon ` +
        '(to select the attack/damage/critical channel). Omit the bracket for other targets.',
    )
  }

  if (bracketIndex === 0) {
    const atkMods = existing[3]
    if (!isPlainObject(atkMods)) {
      throw new EffectTargetError(
        `Effect target "${path}" has no attack-bonus component map at index 3.`,
      )
    }
    const modsChanged = mergeIntoMods(atkMods, effect.bonus, effect.note)
    if (!modsChanged) return false
    existing[0] = sumValues(atkMods)
    return true
  }
  if (bracketIndex === 1) {
    for (const value of Object.values(effect.bonus ?? {})) {
      if (typeof value !== 'number') {
        throw new EffectTargetError(
          `Effect target "${path}": damage bonuses must be numbers (got "${value}").`,
        )
      }
    }
    const damageMods = weaponDamageMods(existing, true)
    if (!damageMods) {
      throw new EffectTargetError(
        `Effect target "${path}" has no damage component map at index 4.`,
      )
    }
    const modsChanged = mergeIntoMods(damageMods, effect.bonus, effect.note)
    return refreshWeaponDamage(existing) || modsChanged
  }
  if (bracketIndex === 2) {
    for (const value of Object.values(effect.bonus ?? {})) {
      if (!isCritComponentValue(value)) {
        throw new EffectTargetError(
          `Effect target "${path}": a critical bonus is a threat-range multiplier ` +
            `such as x2, or a whole number to widen the range by (got "${value}").`,
        )
      }
    }
    if (!effect.bonus) return false
    const critMods = weaponCritMods(existing, true)
    if (!critMods) {
      throw new EffectTargetError(
        `Effect target "${path}" has no room for a critical component map at index 5.`,
      )
    }
    const modsChanged = mergeIntoMods(critMods, effect.bonus, undefined)
    return refreshWeaponCritical(existing) || modsChanged
  }
  throw new EffectTargetError(
    `Effect target "${path}[${bracketIndex}]": only channels 0 (attack), 1 (damage), ` +
      'and 2 (critical) are meaningful on a named weapon.',
  )
}

function applyEffect(
  character: Record<string, unknown>,
  effect: ParsedEffect,
): boolean {
  const { segments, bracketIndex } = parseTargetPath(effect.path)
  const created =
    !effect.bonus && !effect.append && bracketIndex === undefined
      ? createSection(character, segments.slice(0, -1))
      : false
  const resolved = resolveParent(character, segments)
  if (!resolved) {
    throw new EffectTargetError(
      `Effect target "${effect.path}" does not resolve to a known location.`,
    )
  }
  const { parent, key } = resolved

  if (bracketIndex === undefined) {
    return applyWithoutBracket(parent, key, effect.path, effect) || created
  }
  return applyWithBracket(parent, key, bracketIndex, effect.path, effect)
}

/**
 * Creates the empty map at `segments` when it is one of CREATABLE_SECTIONS,
 * is missing, and its own parent exists. True when it created one.
 */
function createSection(
  character: Record<string, unknown>,
  segments: string[],
): boolean {
  if (!CREATABLE_SECTIONS.has(segments.join('.'))) return false
  const resolved = resolveParent(character, segments)
  if (!resolved || resolved.parent[resolved.key] !== undefined) return false
  resolved.parent[resolved.key] = {}
  return true
}

function collectEffectEntries(effectsValue: unknown): ParsedEffect[] {
  if (!Array.isArray(effectsValue)) return []
  const parsed: ParsedEffect[] = []
  for (const raw of effectsValue) {
    const effect = parseEffect(raw)
    if (effect) parsed.push(effect)
  }
  return parsed
}

function getFeatEffects(character: Record<string, unknown>): ParsedEffect[] {
  const special = character.special
  if (!isPlainObject(special)) return []
  const feats = special.feats
  if (!Array.isArray(feats)) return []

  const effects: ParsedEffect[] = []
  for (const featArr of feats) {
    if (!Array.isArray(featArr) || featArr.length < 3) continue
    effects.push(...collectEffectEntries(featArr[2]))
  }
  return effects
}

/**
 * `special.feats` is the only key under `special` with a different (3-tuple,
 * `[name, source, effects?]`) shape — every other key, including the fixed
 * `class-features` key, is a `[name, effects?]` trait list.
 */
const NON_TRAIT_SPECIAL_KEYS = new Set(['feats'])

/**
 * Reads effects out of every trait list under `special` — the fixed
 * `class-features` key (e.g. a paladin's Divine Grace) plus any
 * grouped-by-source key (e.g. `special.elven`, `special.were-rat`,
 * `special.storm-giant`) — each a list of `[name, effects?]` tuples, same
 * effects shape as a feat's. A group may also be split by class
 * (`class-abilities: {rogue: [...]}`), each class a list of the same shape.
 * Traits and class features are always active once granted, same as feats.
 */
function getTraitEffects(character: Record<string, unknown>): ParsedEffect[] {
  const special = character.special
  if (!isPlainObject(special)) return []

  const effects: ParsedEffect[] = []
  const collect = (traits: unknown) => {
    if (!Array.isArray(traits)) return
    for (const traitArr of traits) {
      if (!Array.isArray(traitArr) || traitArr.length < 2) continue
      effects.push(...collectEffectEntries(traitArr[1]))
    }
  }
  for (const [key, traits] of Object.entries(special)) {
    if (NON_TRAIT_SPECIAL_KEYS.has(key)) continue
    // A group split by class, `class-abilities: {rogue: [...], ...}`.
    if (isPlainObject(traits)) Object.values(traits).forEach(collect)
    else collect(traits)
  }
  return effects
}

function getAllItemEffects(inventory: Record<string, unknown>): ParsedEffect[] {
  const effects: ParsedEffect[] = []
  for (const [key, value] of Object.entries(inventory)) {
    if (key.startsWith('_') || key === 'money' || !Array.isArray(value)) {
      continue
    }
    for (const item of value) {
      if (!Array.isArray(item)) continue
      effects.push(...collectEffectEntries(splitItem(item).effects))
    }
  }
  return effects
}

function getActiveItemEffects(
  inventory: Record<string, unknown>,
): ParsedEffect[] {
  const onList = inventory._on as string[] | undefined
  const equippedContainers = onList || ['equipped']

  const effects: ParsedEffect[] = []
  for (const containerName of equippedContainers) {
    const items = inventory[containerName]
    if (!Array.isArray(items)) continue
    for (const item of items) {
      if (!Array.isArray(item)) continue
      effects.push(...collectEffectEntries(splitItem(item).effects))
    }
  }
  return effects
}

/** Bonus key names declared per target path, across every feat/item in the file. */
function collectBonusKeysByPath(
  effects: ParsedEffect[],
): Map<string, Set<string>> {
  const byPath = new Map<string, Set<string>>()
  for (const effect of effects) {
    if (!effect.bonus) continue
    const keys = byPath.get(effect.path) ?? new Set<string>()
    for (const key of Object.keys(effect.bonus)) {
      keys.add(key)
    }
    byPath.set(effect.path, keys)
  }
  return byPath
}

/**
 * Removes bonus keys that some feat/item in the file declares but which are no
 * longer active (e.g. the item was unequipped), leaving currently-active keys
 * untouched so idempotent reruns don't spuriously report a change.
 */
function removeInactiveBonusKeys(
  character: Record<string, unknown>,
  declaredByPath: Map<string, Set<string>>,
  activeByPath: Map<string, Set<string>>,
): boolean {
  let changed = false
  for (const [path, declaredKeys] of declaredByPath.entries()) {
    const activeKeys = activeByPath.get(path)
    const staleKeys = [...declaredKeys].filter((k) => !activeKeys?.has(k))
    if (staleKeys.length === 0) continue

    const { segments, bracketIndex } = parseTargetPath(path)
    const resolved = resolveParent(character, segments)
    if (!resolved) continue
    const { parent, key } = resolved
    const existing = parent[key]

    // Damage and critical: drop the stale keys, then rederive the string.
    if (
      (bracketIndex === 1 || bracketIndex === 2) &&
      isNamedWeaponTuple(existing)
    ) {
      const channelMods =
        bracketIndex === 1
          ? weaponDamageMods(existing, false)
          : weaponCritMods(existing, false)
      if (!channelMods) continue
      for (const bonusKey of staleKeys) {
        if (bonusKey in channelMods) {
          delete channelMods[bonusKey]
          changed = true
        }
      }
      const refreshed =
        bracketIndex === 1
          ? refreshWeaponDamage(existing)
          : refreshWeaponCritical(existing)
      changed = changed || refreshed
      continue
    }

    let mods: Record<string, unknown> | null = null
    let total: number | null = null
    if (bracketIndex === undefined) {
      const tuple = getModsTuple(existing)
      mods = tuple?.mods ?? null
      total = tuple?.total ?? null
    } else if (bracketIndex === 0 && isNamedWeaponTuple(existing)) {
      const atkMods = existing[3]
      mods = isPlainObject(atkMods) ? atkMods : null
      total = typeof existing[0] === 'number' ? existing[0] : null
    }
    if (!mods) continue

    let modsChanged = false
    for (const bonusKey of staleKeys) {
      if (bonusKey in mods) {
        delete mods[bonusKey]
        modsChanged = true
      }
    }
    if (!modsChanged) continue

    const newTotal = sumValues(mods)
    if (bracketIndex === undefined) {
      parent[key] = [newTotal, mods]
    } else if (isNamedWeaponTuple(existing)) {
      existing[0] = newTotal
    }
    changed = changed || newTotal !== total || modsChanged
  }
  return changed
}

function isAbilityEffect(effect: ParsedEffect): boolean {
  return parseTargetPath(effect.path).segments[0] === 'abilities'
}

/** Every declared effect in the file, and the currently active subset. */
function gatherEffects(character: Record<string, unknown>): {
  all: ParsedEffect[]
  active: ParsedEffect[]
} {
  const inventory = isPlainObject(character.inventory)
    ? (character.inventory as Record<string, unknown>)
    : {}

  const featEffects = getFeatEffects(character)
  const traitEffects = getTraitEffects(character)
  return {
    all: expandEffects(character, [
      ...featEffects,
      ...traitEffects,
      ...getAllItemEffects(inventory),
    ]),
    active: expandEffects(character, [
      ...featEffects,
      ...traitEffects,
      ...getActiveItemEffects(inventory),
    ]),
  }
}

/**
 * Resolves an `abilities.<name>` target to its component map (element 2 of
 * `[score, {abbr: mod}, {components}]`), creating `{base: score}` when the
 * ability has no component map yet.
 */
function getAbilityComponents(
  character: Record<string, unknown>,
  path: string,
  create: boolean,
): Record<string, unknown> | null {
  const { segments, bracketIndex } = parseTargetPath(path)
  if (bracketIndex !== undefined || segments.length !== 2) {
    throw new EffectTargetError(
      `Effect target "${path}": ability score targets must be "abilities.<name>" with no bracket.`,
    )
  }
  const abilities = character.abilities
  const ability = isPlainObject(abilities) ? abilities[segments[1]!] : undefined
  if (!Array.isArray(ability) || typeof ability[0] !== 'number') {
    throw new EffectTargetError(
      `Effect target "${path}" does not resolve to a known ability score.`,
    )
  }
  if (isPlainObject(ability[2])) return ability[2]
  if (!create) return null
  const components: Record<string, unknown> = { base: ability[0] }
  ability[2] = components
  return components
}

/**
 * Propagates `abilities.<name>` effects into ability score component maps.
 * Runs before ability scores are calculated so the new score and modifier
 * flow through the rest of the sheet in the same pass; the score itself is
 * resummed by calculateAbilityScores, not here.
 */
export function propagateAbilityEffects(
  data: { character?: Record<string, unknown> },
  hasChanges: boolean,
): boolean {
  const character = data.character
  if (!character) return hasChanges

  const { all, active } = gatherEffects(character)
  const allAbility = all.filter(isAbilityEffect)
  const activeAbility = active.filter(isAbilityEffect)

  const activeByPath = collectBonusKeysByPath(activeAbility)
  for (const [path, declaredKeys] of collectBonusKeysByPath(allAbility)) {
    const components = getAbilityComponents(character, path, false)
    if (!components) continue
    for (const key of declaredKeys) {
      if (!activeByPath.get(path)?.has(key) && key in components) {
        delete components[key]
        hasChanges = true
      }
    }
  }

  for (const effect of activeAbility) {
    if (!effect.bonus) {
      throw new EffectTargetError(
        `Effect target "${effect.path}": ability score targets need a numeric bonus dict.`,
      )
    }
    for (const value of Object.values(effect.bonus)) {
      if (typeof value !== 'number') {
        throw new EffectTargetError(
          `Effect target "${effect.path}": ability score bonuses must be numbers.`,
        )
      }
    }
    const components = getAbilityComponents(character, effect.path, true)!
    if (mergeIntoMods(components, effect.bonus, undefined)) hasChanges = true
  }

  return hasChanges
}

/**
 * Propagates feat and equipped-item effects (see docs/bnb-core-item-feat-effects.md)
 * onto the rest of the character sheet. Ability score targets are handled
 * earlier by propagateAbilityEffects and skipped here.
 */
export function propagateEffects(
  data: { character?: Record<string, unknown> },
  hasChanges: boolean,
): boolean {
  const character = data.character
  if (!character) return hasChanges

  const gathered = gatherEffects(character)
  const allEffects = gathered.all.filter((e) => !isAbilityEffect(e))
  const activeEffects = gathered.active.filter((e) => !isAbilityEffect(e))

  const declaredByPath = collectBonusKeysByPath(allEffects)
  const activeByPath = collectBonusKeysByPath(activeEffects)
  if (removeInactiveBonusKeys(character, declaredByPath, activeByPath)) {
    hasChanges = true
  }

  if (reconcileListEffects(character, allEffects, activeEffects)) {
    hasChanges = true
  }

  for (const effect of activeEffects) {
    if (effect.append) continue
    if (applyEffect(character, effect)) {
      hasChanges = true
    }
  }

  return hasChanges
}
