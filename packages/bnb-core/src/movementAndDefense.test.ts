import { describe, it, expect } from 'vitest'
import { parse as parseYAML } from 'yaml'
import { updateCalculatedFields } from './index'

interface Options {
  size?: string
  legs?: number
  strength?: number
  dex?: number
  speed?: number
  load?: string
  armor?: string
  extraSkills?: string
  templates?: string
}

function character({
  size = 'M',
  legs,
  strength = 10,
  dex = 2,
  speed = 30,
  load = '10 lbs',
  armor,
  extraSkills = '',
  templates = '',
}: Options): string {
  const strMod = Math.floor((strength - 10) / 2)
  return `---
character:
  description:
    name: Test
    race: Test
    alignment: N
    size: ${size}${legs ? `\n    legs: ${legs}` : ''}
  abilities:
    strength: [${strength}, str: ${strMod}]
    dexterity: [${10 + dex * 2}, dex: ${dex}]
    constitution: [10, con: 0]
    intelligence: [10, int: 0]
    wisdom: [10, wis: 0]
    charisma: [10, cha: 0]
  combat:
    initiative: [${dex}, dex: ${dex}]
    defense:
      ac: [${10 + dex}, {base: 10, dex: ${dex}}]
      touch-ac: [${10 + dex}, {base: 10, dex: ${dex}}]
      flat-footed-ac: [10, base: 10]
  movement:
    speed: [${speed}, base: ${speed}]
    load: [${load}, equipped: ${load}]
    capacity: {light: 0 lbs, medium: 0 lbs, heavy: 0 lbs, lift: 0 lbs, drag: 0 lbs}
  skills:
    climb: [${strMod}, str: ${strMod}]${extraSkills}
  inventory:
    _on: [equipped]
    equipped:${armor ? `\n      - ${armor}` : ' []'}
${templates}`
}

function calc(options: Options) {
  return parseYAML(updateCalculatedFields(character(options))).character
}

describe('carrying capacity', () => {
  it('uses the table for a Medium biped', () => {
    expect(calc({ strength: 10 }).movement.capacity).toEqual({
      light: '33 lbs',
      medium: '66 lbs',
      heavy: '100 lbs',
      lift: '200 lbs',
      drag: '500 lbs',
    })
  })

  it('scales by ×3/4 for Small', () => {
    expect(calc({ strength: 10, size: 'S' }).movement.capacity).toMatchObject({
      light: '25 lbs',
      medium: '50 lbs',
      heavy: '75 lbs',
    })
  })

  it('scales by ×1.5 for a Medium quadruped', () => {
    expect(calc({ strength: 16, legs: 4 }).movement.capacity.heavy).toBe(
      '345 lbs',
    )
  })

  it('scales by ×4 for Huge', () => {
    expect(calc({ strength: 20, size: 'H' }).movement.capacity.heavy).toBe(
      '1600 lbs',
    )
  })

  it('multiplies by 4 for every 10 points of Strength above 29', () => {
    expect(calc({ strength: 30 }).movement.capacity.heavy).toBe('1600 lbs')
    expect(calc({ strength: 39 }).movement.capacity.heavy).toBe('5600 lbs')
  })

  it('puts a Small character at medium load sooner', () => {
    const c = calc({ strength: 10, size: 'S', speed: 20, load: '30 lbs' })
    expect(c.movement.speed[0]).toBe(15)
    expect(c.combat.defense['max-dex']).toEqual([3, { 'medium-load': 3 }])
  })
})

describe('max dex', () => {
  it('is written from equipped armor', () => {
    const c = calc({
      dex: 4,
      armor:
        '[Breastplate, 1, armor, 30 lbs, 200 gp, {ac: 5, max-dex: 3, acp: -4}, [medium-armor]]',
    })
    expect(c.combat.defense['max-dex']).toEqual([3, { armor: 3 }])
    expect(c.combat.defense.ac[1].dex).toBe(3)
  })

  it('is removed once nothing limits Dex', () => {
    const yaml = character({ dex: 4 }).replace(
      '      flat-footed-ac: [10, base: 10]',
      '      flat-footed-ac: [10, base: 10]\n      max-dex: [3, medium-load: 3]',
    )
    const c = parseYAML(updateCalculatedFields(yaml)).character
    expect(c.combat.defense['max-dex']).toBeUndefined()
  })
})

describe('speed and run', () => {
  it('adds run at ×4 speed', () => {
    expect(calc({ speed: 30 }).movement.run).toEqual([120, { base: 'x4' }])
  })

  it('recalculates run after a medium load slows the character', () => {
    const c = calc({ strength: 10, load: '50 lbs' })
    expect(c.movement.speed[0]).toBe(20)
    expect(c.movement.run).toEqual([80, { base: 'x4' }])
  })

  it('runs at ×3 under a heavy load', () => {
    const c = calc({ strength: 10, load: '90 lbs' })
    expect(c.movement.run).toEqual([60, { base: 'x3' }])
  })

  it('runs at ×3 in heavy armor', () => {
    const c = calc({
      dex: 0,
      armor:
        '[Full Plate, 1, armor, 50 lbs, 1500 gp, {ac: 8, max-dex: 1, acp: -6}, [heavy-armor]]',
      strength: 18,
    })
    expect(c.movement.speed[0]).toBe(20)
    expect(c.movement.run).toEqual([60, { base: 'x3' }])
  })

  it('uses the PHB reduced-speed table (50 ft → 35 ft)', () => {
    const c = calc({ speed: 50, strength: 10, load: '50 lbs' })
    expect(c.movement.speed[0]).toBe(35)
  })
})

describe('synergy', () => {
  it('reads ranks written as [total, {class: n}]', () => {
    const c = calc({
      extraSkills: `
    handle-animal: [7, {cha: 0, ranks: [7, ranger: 7]}]
    ride: [2, {dex: 2}]`,
    })
    expect(c.skills.ride).toEqual([4, { dex: 2, 'synergy-handle-animal': 2 }])
  })

  it('treats know-* skills as knowledge-*', () => {
    const c = calc({
      extraSkills: `
    know-arcana: [5, {int: 0, ranks: 5}]
    spellcraft: [0, int: 0]`,
    })
    expect(c.skills.spellcraft[1]['synergy-knowledge-arcana']).toBe(2)
  })

  it('does not add conditional synergies', () => {
    const c = calc({
      extraSkills: `
    search: [5, {int: 0, ranks: 5}]
    survival: [0, wis: 0]`,
    })
    expect(c.skills.survival).toEqual([0, { wis: 0 }])
  })
})

describe('templates', () => {
  it('leaves template effect deltas alone', () => {
    const c = calc({
      dex: 2,
      templates: `  templates:
    hybrid-form:
      active: false
      effects:
        combat:
          initiative: [3, dex: 3]`,
    })
    expect(c.templates['hybrid-form'].effects.combat.initiative).toEqual([
      3,
      { dex: 3 },
    ])
  })
})

describe('melee weapons', () => {
  function melee(strength: number, weapons: string) {
    const yaml = character({ strength }).replace(
      '    defense:\n',
      `    attack:
      bab: [5, fighter: 5]
      melee:
        _: [${5 + Math.floor((strength - 10) / 2)}, {bab: 5, str: ${Math.floor((strength - 10) / 2)}}]
${weapons}
    defense:\n`,
    )
    return parseYAML(updateCalculatedFields(yaml)).character.combat.attack.melee
  }

  it('does not multiply a Str penalty for a two-handed weapon', () => {
    const m = melee(
      8,
      '        quarterstaff: [4, 1d6-1, x2, {_: 4}, {str: -1}, [quarterstaff, 2-hand]]',
    )
    expect(m.quarterstaff[1]).toBe('1d6-1')
  })

  it('still multiplies a Str bonus for a two-handed weapon', () => {
    const m = melee(
      14,
      '        greatsword: [7, 2d6+2, 19-20/x2, {_: 7}, {str: 2}, [greatsword, 2-hand]]',
    )
    expect(m.greatsword[1]).toBe('2d6+3')
  })

  it('leaves an attack that lists its own BAB alone', () => {
    const m = melee(
      14,
      '        lion-shield: [5, 2d6, x2, bab: 5, damage: 2d6, [shield]]',
    )
    expect(m['lion-shield'][0]).toBe(5)
  })
})
