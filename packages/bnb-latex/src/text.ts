// Short words stay lowercase inside a title ("Bow of the Wintermoon")
const SMALL_WORDS = new Set(['a', 'an', 'and', 'of', 'or', 'the', 'to', 'vs'])

// Abbreviations that stay all capitals in a title ("AC vs Incorporeal")
const ACRONYMS = new Set(['ac'])

export function formatTitleKey(key: string): string {
  return key
    .split('-')
    .map((part, index) => {
      if (part.length === 0) {
        return part
      }
      if (ACRONYMS.has(part)) {
        return part.toUpperCase()
      }
      if (index > 0 && SMALL_WORDS.has(part)) {
        return part
      }
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(' ')
}

/**
 * A weapon key as a name. Keys can't hold "+", so a lone 1–5 is the
 * weapon's enhancement bonus: "sickle-1-solo" → "Sickle +1 Solo".
 */
export function formatWeaponName(key: string): string {
  return formatTitleKey(key)
    .split(' ')
    .map((word) => {
      if (/^[1-5]$/.test(word)) return `+${word}`
      if (/^mw$/i.test(word)) return 'MW'
      return word
    })
    .join(' ')
}
