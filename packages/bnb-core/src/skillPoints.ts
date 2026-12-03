export interface SkillPointMismatch {
  fieldName: '_points'
  available: number
  distributed: number
}

export function formatSkillPointMismatch(mismatch: SkillPointMismatch): string {
  return `Distributed skill points (${mismatch.distributed}) do not match available skill points (${mismatch.available}).`
}

/**
 * Points spent on a skill. A rank costs one point in a class skill and two in
 * a cross-class skill, so when ranks carry a per-class breakdown
 * (`ranks: [8, {dragon: 16}]`) the breakdown values are the points spent.
 * Without a breakdown, ranks are assumed to have been bought at one point each.
 */
function getPointsSpent(skill: unknown): number | undefined {
  if (!Array.isArray(skill) || skill.length < 2) return undefined

  const components = skill[1]
  if (
    !components ||
    typeof components !== 'object' ||
    Array.isArray(components)
  )
    return undefined

  const ranks = (components as Record<string, unknown>).ranks
  if (typeof ranks === 'number') return ranks
  if (!Array.isArray(ranks) || typeof ranks[0] !== 'number') return undefined

  const breakdown = ranks[1]
  if (breakdown && typeof breakdown === 'object' && !Array.isArray(breakdown)) {
    const points = Object.values(breakdown as Record<string, unknown>).filter(
      (value): value is number => typeof value === 'number',
    )
    if (points.length > 0) return points.reduce((sum, value) => sum + value, 0)
  }
  return ranks[0]
}

/**
 * Compares the available skill-point total with the points spent on
 * individual skills (see `getPointsSpent`). This reports a mismatch without
 * changing either value.
 */
export function getSkillPointMismatch(
  data: unknown,
): SkillPointMismatch | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined

  const character = (data as Record<string, unknown>).character
  if (!character || typeof character !== 'object' || Array.isArray(character))
    return undefined

  const skills = (character as Record<string, unknown>).skills
  if (!skills || typeof skills !== 'object' || Array.isArray(skills))
    return undefined

  const skillRecord = skills as Record<string, unknown>
  const fieldName = '_points'
  const pointEntry = skillRecord[fieldName]
  if (!Array.isArray(pointEntry) || typeof pointEntry[0] !== 'number')
    return undefined

  let distributed = 0
  for (const [skillName, skill] of Object.entries(skillRecord)) {
    if (skillName.startsWith('_')) continue
    distributed += getPointsSpent(skill) ?? 0
  }

  const available = pointEntry[0]
  if (available === distributed) return undefined

  return { fieldName, available, distributed }
}
