# bnb-core Item/Feat Effect Propagation

This document defines how equipped inventory items, feats, class features, and grouped special
traits attach calculated bonuses or display-only notes to arbitrary parts of a BeefBrain character
sheet.

## Context

Calculated fields throughout `bnb-core` follow a `[total, {componentKey: value, ...}]` tuple
pattern (skills, saves, AC, attacks, initiative, etc.). Before this feature, the only way for
equipped gear to contribute a bonus anywhere was `propagateEquipmentToAbilities`
(`packages/bnb-core/src/updateCalculatedFields.ts`), which is narrowly scoped to ability scores.

Example "final" fixtures had long included a `special.feats` list with a trailing tuple element
that looked like it declared effects (e.g. `["combat.attack.melee[longsword]", {atk: 1, note:
weapon-focus-longsword}]`), but no code anywhere in `bnb-core`, `bnb-latex`, or `bnb-web` ever read
that element — it was hand-authored, inert documentation. In real hand-authored character data
(then under `reference_material/beefy_boys_spreadsheets/yaml/`, now `data/parties/`) the same idea had already drifted into
more than ten mutually incompatible shapes with no engine to make any of them consistent.

This document defines the one shape going forward, shared by feats and items, and the engine that
makes it real.

## Design principle: positional, not labeled

BeefBrain YAML favors inferring meaning from position over labeled keys, so people can read and
hand-edit character sheets without learning a schema. An effect is a plain array:

```
[targetPath]
[targetPath, bonusDict]
[targetPath, listEntry]
[targetPath, noteString]
[targetPath, bonusDict, noteString]
```

- **`targetPath`** (string, required) — a dot-separated path rooted at `character`, e.g.
  `skills.use-magic-device`, `combat.initiative`, `combat.defense.special`. No leading dot, no
  `character.` prefix. A bracket suffix (`combat.attack.melee.longsword[0]`) is used **only** to pick
  a numeric channel on a named weapon — see "Target shapes" below. Every other target is written with
  no bracket at all, including tag/note pushes.
- **`bonusDict`** (plain object, optional) — **key names should identify the source** (the feat or
  item name, slugified: `weapon-focus-longsword`, `magic-ring`), not a generic category
  (`atk`, `feats`). Values are numbers. Merged directly into the target's existing component map —
  there is no `bonus:` wrapper key, and no separate `note` needed alongside it: the key name itself
  documents what the bonus is. Naming keys this way is what makes same-key collisions between
  unrelated sources rare in practice (see "Known limitation" below).
- **`noteString`** (string, optional) — a human-readable reminder, written as a full sentence
  (`"Blind Fight: reroll concealment misses"`), not a terse slug. Used on its own (no `bonusDict`)
  when a feat/item has a real rules effect that isn't a simple numeric bonus. The engine figures out
  where it goes from the target's shape — see `applyNoteOnly` below — no bracket needed.
- **`listEntry`** (array, optional) — one source-owned entry for a managed list target. Currently
  `spells._.dc-modifiers` is managed this way. Its second tuple value identifies the source:
  `[1, spell-focus, {school: evocation}]`. Each calculation pass reconciles managed entries to the
  active feat/trait/equipped-item effects. Entries whose source is `manual`, and non-tuple entries,
  are preserved.

A feat is `[name, source, effects?]`. An item is `[name, qty, category, weight, price, props?, tags?,
effects?]` — effects is the item tuple's new (optional) 8th element, after tags. A class feature or
grouped special trait is `[name, effects?]` — see "Grouped special traits and class features"
below. `effects` in all cases is a list of zero or more of the arrays above.

```yaml
special:
  feats:
    - [Weapon Focus (Longsword), fighter: 1, [["combat.attack.melee.longsword[0]", {weapon-focus-longsword: 1}]]]
    - [Blind-Fight, level: 1, [[combat.defense.special, "Blind Fight: no advantage to invisible melee attackers"], [combat.attack.melee._, "Blind Fight: reroll concealment misses"], [movement.special, "Blind Fight: 1/2 penalty when unable to see"]]]
    - [Improved Initiative, human: 1, [[combat.initiative, {improved: 4}]]]
  storm-giant:
    - [Enhanced Swimming, [[skills.swim, "+8 for special actions/avoid hazards, can always take 10, swim 'run', ignore weight penalties"]]]
inventory:
  equipped:
    - [ring of use magic device, 1, wondrous, 0 lbs, 5000 gp, {}, [], [[skills.use-magic-device, {magic-ring: 5}]]]
```

Note the quotes around any path with a bracket suffix (`"combat.attack.melee.longsword[0]"`) — YAML's flow-sequence syntax treats an unquoted `[` as the start of a nested sequence, so a bracket-suffixed path must be quoted to parse as a single string. Paths with no bracket don't need quoting.

Feats/items with no meaningful calculable or displayable target simply omit `effects` entirely
(e.g. `[Exotic Weapon Proficiency (Bastard Sword), fighter: 1]`) — there is no obligation to model
every rules text as an effect.

## Grouped special traits and class features

`special.feats` is the only key under `special` with the 3-tuple `[name, source, effects?]` shape.
Every other key — the fixed `class-features` key, plus any freely-named **trait source** key
(a race, template, curse, or anything else that grants a bundle of traits as a unit: `elven`,
`were-rat`, `storm-giant`, ...) — is a list of `[name, effects?]` tuples: the same effects shape as
a feat's, minus the source dict, since the source is already the key (or, for `class-features`, the
fact that it's a class feature) the entry lives under:

```yaml
special:
  feats:
    - [Iron Will, level: 1]
  class-features:
    - ["Turn Undead (4/day, 2d6+5, turning check 1d20+5)"]
    - [Divine Grace, [[combat.saves.fortitude, {cha: 0}], [combat.saves.reflex, {cha: 0}], [combat.saves.will, {cha: 0}]]]
  elven:
    - [Keen Senses, []]
  were-rat:
    - [Scent, []]
    - [Cunning, [[skills.hide, {were-rat: 4}]]]
```

A group may also be split by class (`class-abilities: {rogue: [...], ranger: [...]}`); each class's
list is read the same way.

Trait/class-feature effects propagate exactly like feat effects — bonuses merge into a
`[total, {mods}]` target and resum, notes go wherever `applyNoteOnly` decides based on the target's
shape — and, like feats, they're always active once present (no equip/unequip concept). A feature
with nothing calculable or displayable, like Turn Undead above, is simply a name with no `effects`
element at all — same as a feat with no meaningful target. Quote a name that contains a comma
(`"Turn Undead (4/day, ...)"`) since YAML's flow-sequence syntax would otherwise split it into
several list items.

A few keys under `special` hold plain names instead, with no effects, and the sheet prints them in
blocks of their own rather than as abilities: `proficiencies`, `languages`, and `senses`. `senses`
lists the character's real senses beyond normal sight and hearing, each with its range, on one line:

```yaml
special:
  racial:
    - Low-light Vision
  were-rat-abilities:
    - Scent (detect presence 30' or 60' downwind, pinpoint 5')
  senses: ["Scent (30ft, 60ft downwind)", Low-light Vision]
  languages:
    - Common
    - Elven
```

A sense usually comes from a racial trait or class feature, which stays under its own source as
well: the trait records where the sense comes from, and `senses` is what the character sheet prints
(page 1's Awareness block, beside the languages). Keep a sense in step with the trait by hand when
one changes; nothing derives one from the other.

The point of grouping traits by source is that a whole source can be added or removed as a unit: if
an elf is cured of lycanthropy, deleting the `were-rat` key removes exactly those traits and
effects, leaving `elven` (and `feats`, `class-features`) untouched. See "Cleanup on equip/unequip
and feat changes" below for what happens to previously-written bonus values when a source is
deleted rather than emptied.

### Piggybacking an ability modifier onto a bonus (Divine Grace)

A feat/trait bonus is normally a fixed number frozen at authoring time (`{weapon-focus-longsword:
1}`) — right for something like a weapon feat, wrong for a paladin's Divine Grace, whose value must
track the *current* Charisma modifier as it changes (leveling, an ability-boosting item, a curse).

Rather than invent a formula language for effects, Divine Grace's bonus dict uses the reserved key
name `cha` — one of the schema's `componentBindings` names (`str`/`dex`/`con`/`int`/`wis`/`cha`/
`bab`) — instead of a source-slugged key. `applyComponentBindings` (`genericEngine.ts`) already
walks the whole character tree every calculation pass rewriting any `mods` key matching a binding
name to that binding's live value and resumming; this is the exact same mechanism spell-like
ability DCs already piggyback on (see `DND35-QUESTIONS.md` #11). `updateCalculatedFields` runs
component bindings a second time immediately after effect propagation (step 7.6) specifically so
that a `cha` key an effect just introduced (or reset back to its authored placeholder value) is
corrected to the live modifier in the *same* pass — otherwise it would take an extra recalculation
to converge.

This only works for the reserved binding names, and only because their meaning (the current value
of a named ability modifier) is unambiguous no matter which feat/trait/class-feature declared them
— it deliberately breaks the "name your bonus key after its source" collision-avoidance convention
(see "Known limitation" below), which is fine here since two different sources both wanting "the
current Charisma modifier" at the same target should in fact collide (both would write the same
value, from the same live number). A calculated bonus that isn't simply "the current value of one
of these seven bindings" still has no engine support — it needs a real numeric bonus dict, same as
any other feat/item effect.

## Target shapes and bracket semantics

The engine resolves a path's segments via plain property access on `character`. What happens next
depends on whether the effect carries a `bonusDict` or just a `noteString`, and on the shape found at
the target.

**Bonus effects** (`bonusDict` present) always need a `[total, {mods}]`-shaped target:

1. **Plain `[total, {mods}]`** — skills, saves, initiative, speed, grapple, AC / touch-AC /
   flat-footed-AC, ACP (`skills._acp`), and the mods element (index 1) of a generic attack tuple
   (`combat.attack.melee._`). No bracket needed. `bonusDict` merges into `mods`, the total is resummed
   via `sumValues` and written back to element 0.
2. **Named weapon channel** (`combat.attack.melee.longsword[0]`) — a named weapon tuple
   (`[total, damage, critical, {atkMods}, {dmgMods}, {critMods}?, [tags]]`) has three channels, so a
   bonus there needs a bracket to say which one:
   - `[0]` attack: merges into element 3 (`atkMods`), resums into element 0.
   - `[1]` damage: merges into element 4 (`dmgMods`, created if missing), resums it and splices the
     total into the damage string's flat modifier. Values must be numbers.
   - `[2]` critical: merges into element 5 (`critMods`), which derives the critical string — see
     "Damage and critical channels" below. Values are a threat-range multiplier (`x2`) or a whole
     number.

   A bracket anywhere else (a non-weapon target, or any index but 0/1/2) throws.
3. **Ability score** (`abilities.strength`) — no bracket. `bonusDict` merges into the ability's
   component map (element 2 of `[score, {str: mod}, {components}]`); if the ability has no component
   map yet, one is created as `{base: <current score>}`. Values must be numbers, since ability scores
   are resummed with the stricter `sumOfValues`. Ability effects are applied by
   `propagateAbilityEffects` at step 0 of `updateCalculatedFields`, *before* ability scores and
   modifiers are calculated, so the new modifier reaches attacks, saves, skills, etc. in the same
   pass. Stale keys are cleaned up the same way as every other effect (see below).
   ```yaml
   - [Belt of Giant's Strength +4, 1, gear, 1 lb, 16000 gp, {}, [magic, waist-slot], [[abilities.strength, {belt-enhancement: 4}]]]
   ```
   The older props form (`{str: 4}` / `{str-enhancement: 4}` in element 5, handled by
   `propagateEquipmentToAbilities`) still works, but only for those fixed key names.
4. **Anything else** throws `EffectTargetError`.

**Note-only effects** (no `bonusDict`) never use a bracket — there's no numeric channel to
disambiguate, so the target's own shape says where the note goes (`applyNoteOnly` in
`propagateEffects.ts`):

- Target doesn't exist yet → create it as a fresh `[note]` tag list (how `movement.special` gets
  populated the first time a feat references it).
  Its parent must exist, except `combat.attack.options`, an optional section that a note creates
  when the character has none yet. A note aimed at `combat.attack.options.<name>` is how a feat,
  racial trait or class ability puts itself in the sheet's Attack Options (`[Flyby Attack, hd: 3,
  [[combat.attack.options.flyby-attack, move before and after a standard action in flight]]]`);
  several aimed at one name collect their notes in one list, and so one row. A path alone, with
  no note (`[Distracting Attack, [[combat.attack.options.distracting-attack]]]`), lists the entry
  with no notes.
- Target is already a flat tag list (`combat.defense.special: [...]`) → push the note onto it.
- Target is a tuple whose *last* element is itself an array (`combat.attack.melee._: [total, {mods},
  [tags]]`, and this also covers a named weapon's trailing tags array) → push the note onto that
  trailing array, not the mods object.
- Target is a plain `[total, {mods}]` tuple with no trailing array → merge the note into `mods` under
  a `note` key. This is a rare fallback; most note-worthy targets have a dedicated tag list.

This means the exact same `combat.attack.melee._` path takes a bonus at element 1 (no bracket) but
takes a note at element 2 (also no bracket) — the presence of `bonusDict` vs `noteString` on the
effect itself, not a bracket, decides which.

**Managed list effects** require an array target and do not accept a bracket. Unlike numeric bonus
maps, their source is part of the appended tuple, so the engine can replace stale values and remove
entries whose source is no longer active. Use `manual` as the source for a list entry that must not
be managed by effects:

```yaml
spells:
  _:
    dc-modifiers:
      - [1, spell-focus, {school: evocation}]
      - [2, manual, {spell: custom-spell}]
special:
  feats:
    - [Spell Focus (Evocation), {level: 3}, [[spells._.dc-modifiers, [1, spell-focus, {school: evocation}]]]]
```

### Selecting targets by tag

A weapon feat applies to every attack made with that weapon, however the attack lines are named.
Two selector segments let one effect reach all of them:

- `#tag` matches every key at that level whose value ends with a tag list containing `tag`, as a
  named weapon does (`[20, 1d6+6, x2, {...}, {...}, [sickle, two-weapon]]`).
- `*` matches every key at that level, except `_`-prefixed ones such as the `_` base line.

```yaml
special:
  feats:
    # every sickle line, melee or ranged
    - [Weapon Focus (Sickle), fighter: 2, [["combat.attack.*.#sickle[0]", weapon-focus: 1]]]
```

Before applying effects, the engine expands a selector path into the concrete paths it matches right
now (`combat.attack.melee.sickle[0]`, ...), so each match is then handled, and cleaned up, exactly
like a hand-written path. A selector that matches nothing applies nowhere and is not an error: a
Weapon Focus for a weapon the character hasn't listed yet starts working once a line tagged with
that weapon appears. Quote a selector path: it usually carries a bracket, and a plain YAML scalar
can't start with `*`.

One gap: cleanup only reaches lines the selector matches now. If a tag is removed from a weapon
line, a bonus the selector already wrote there stays until it is deleted by hand.

### Damage and critical channels

Damage is a dice-and-modifier string (`1d8+2 slashing`) and critical a threat-range string
(`19-20/x2`), so neither is a plain sum. Both are derived from a component map instead, by helpers
in `packages/bnb-core/src/weaponTuple.ts` that the effects engine and the melee/ranged weapon passes
share:

- **Damage** (`[1]`): element 4's numbers are summed (with the usual stacking rules; dice strings
  such as `slashing: 1d10` are ignored) and the total replaces the flat modifier after the leading
  dice: `1d10+8+1d6 electricity` becomes `1d10+10+1d6 electricity`. A string with no modifier gets
  one added after its first dice (`7d6 sonic` -> `7d6+2 sonic`) unless the total is 0. Melee and
  ranged weapons both resum every pass; melee also keeps `str` in step with the Str modifier, while a
  ranged weapon's `str` is entered by hand (a composite bow's rating caps it).

  ```yaml
  - [Weapon Specialization (Bastard Sword), fighter: 6, [["combat.attack.*.#bastard-sword[1]", weapon-specialization: 2]]]
  ```

- **Critical** (`[2]`): the critical string can't hold its own base, since a recalculation would
  double an already-doubled range. The first critical effect on a weapon therefore records the
  current string as `base` in a component map at element 5 (filling an empty `{}` already there, or
  inserting one before the tags), and the string is rederived from that map every pass:

  ```yaml
  # Improved Critical (Bastard Sword): [["combat.attack.*.#bastard-sword[2]", improved-critical: x2]]
  bastard-sword: [22, 1d10+10, 17-20/x2, {_: 19, weapon-focus: 1}, {str: 6, weapon-specialization: 2}, {base: 19-20/x2, improved-critical: x2}, [bastard-sword]]
  ```

  A value `xN` multiplies the threat range; following D&D 3.5, multipliers don't stack (Improved
  Critical and keen together still only double), so only the largest applies. A whole number then
  widens the range by that many. A base without a range (`x3`) counts as `20/x3`, so doubling it
  gives `19-20/x3`. When the last modifier goes (the item is unequipped or the effect removed), the
  string returns to `base` and the map is taken away. The critical *multiplier* (`x2` -> `x3`) isn't
  modelled; nothing asks for it yet.

## Cleanup on equip/unequip and feat changes

Every calculation pass:

1. Collect every `(target, bonusKey)` pair declared by *any* feat, *any* grouped trait, and *any*
   item **currently present in the file being calculated**, regardless of whether the item is
   presently equipped. This is the universe of keys the engine is allowed to touch on this pass.
2. Delete each such key from its target's component map, if present.
3. Re-apply only the currently active subset: all feats and grouped traits (both are always active
   once granted) plus items in the equipped container(s) named by `inventory._on` (the same
   containers `propagateEquipmentToAbilities` already uses).
4. Resum every touched target via `sumValues`.

This mirrors the existing "clear stale keys, then reapply" pattern already used by
`propagateEquipmentToAbilities`, and needs no extra bookkeeping across calculation passes — as long
as the source that declared a key is still present in the file. **This is a real limitation, not
just a style note**: because bonus key names are freeform (`magic-ring`, `atk`, `feats`, ...) rather
than a fixed recognizable pattern (contrast `propagateEquipmentToAbilities`'s `-enhancement` suffix,
or `propagateToSynergy`'s fixed `synergy-<source>` shape), the engine can only reconcile keys whose
*declaring effect entry is still in the file*, active or not. If a feat or item is deleted from the
YAML entirely (not just unequipped), any value it previously wrote is indistinguishable from a value
the player typed by hand, and is left behind. Removing a feat/item's effect should be paired with
manually clearing the value it wrote, the same as removing any other hand-maintained bonus.

## Bonus types and stacking

Following D&D 3.5, most bonuses of the same *type* don't stack: only the largest applies. A
component key declares its type either exactly (`deflection: 1`) or as a `<source>-<type>` suffix
(`vest-resistance: 2`, `belt-enhancement: 4`). Every total in bnb-core (skills, saves, AC, attacks,
ability scores, schema `sum(components)` formulas, ...) is summed by `sumStacked`
(`packages/bnb-core/src/bonusStacking.ts`), which keeps only the largest positive value per type:

```yaml
# Improved Stamina armor (+3 resistance) and a Vest of Resistance +2: Fortitude gets +3, not +5
fortitude: [14, {ranger: 5, fighter: 3, rogue: 1, con: 2, armor-resistance: 3, vest-resistance: 2}]
```

The non-stacking types are `alchemical`, `armor`, `competence`, `deflection`, `enhancement`,
`inherent`, `insight`, `luck`, `morale`, `natural`, `profane`, `racial`, `resistance`, `sacred`,
`shield` and `size` (`NON_STACKING_BONUS_TYPES`). Everything else stacks: dodge and circumstance
bonuses, untyped keys (`weapon-focus`, `ranks`, `base`, ...), and **all penalties** (negative
values), even of the same type.

Name item and feat bonus keys `<source>-<type>` so they both identify their source (see below) and
stack correctly. The type is read from the key alone, so bnb-core doesn't need to know anything
about the item.

## Editing effects in the web app

The web app's item editor shows an item's props and editable effects as one `key: value` line
each (`itemEditLines` / `editItemFromLines` in `packages/bnb-core/src/itemTuple.ts`):

- `key: value` with no dot in the key is a plain prop (`charges: 3`).
- `<target>.<bonus-key>: <number>` is a bonus effect on `<target>`, e.g.
  `abilities.strength.belt-enhancement: 4`. Lines with the same target merge into one effect.
- `<target>: <text>` (a dotted key with a text value) is a note effect.

Effects the editor can't express this way (managed list entries, a bonus with a note) are kept as
they are.

## Known limitation: same-key collisions

Bonus keys are author-chosen, not auto-generated, so two unrelated sources can still legally choose
the same key at the same target — the engine does not sum same-key contributions from different
sources, the last one applied wins. **Naming bonus keys after their source** (`weapon-focus-longsword`,
`magic-ring`) rather than a generic category (`atk`, `feats`) is how this is avoided in practice: two
different feats/items essentially never share a slugified name. This isn't a rule the engine enforces
— it's a convention — so it's still possible to collide by choosing the same generic key on purpose,
same as BeefBrain's older categorical component keys (`feats`, `racial`, `class`) always could. If
colliding contributions ever need to legitimately stack, that's a follow-up (summing when both values
are plain numbers under a shared key), not something this pass solves.

## Out of scope

- Migrating the real player data (then `reference_material/beefy_boys_spreadsheets/`) as part of
  this pass. It has since moved to `data/parties/`, uses effects, and is exercised by the bnb-latex
  and bnb-web tests.
- Changing a weapon's critical multiplier (`x2` -> `x3`); only the threat range is modelled.
- Automatic governing-ability lookup for skills missing their ability-mod component key — this
  engine only ever adds/removes the keys it owns; it does not validate or backfill the rest of a
  skill's component map.
