# D&D 3.5e Implementation Questions

All questions resolved as of 2026-09-03.

## Resolved

1. **Flat-footed AC structure**: Use spread format (separate single-key maps). `[6, base: 10, dex: -4]` not `[6, {base: 10, dex: -4}]`.

2. **Weapon damage strings**: Keep as human-readable strings. Improve regex for 2-handed (1.5x Str), off-hand (0.5x Str), ranged (no Str).

3. **Skill naming**: Prefix-based ability mapping — `perform-*` → cha, `craft-*` → int, `knowledge-*` → int, `profession-*` → wis.

4. **Max Dex**: Derive from equipped armor AND load (take worse). Cap dex in AC when max-dex < dex mod.

5. **ACP**: Derive from armor + shield (summed) vs load (take worse). Stored at `skills._acp` (not under defense, since it only affects skills). Propagate to skills.

6. **HP**: `max-hp` has `con` (= con_mod × total_HD) and `rolls` (= sum of all class hp). Classes track individual rolls: `fighter: [3, hp: [10, 8, 6], {hd: 10, bab: good, fort: good, ref: poor, will: poor}]` (the older `fighter: [3, {hd: 10, hp: [10, 8, 6]}]` still parses).

7. **Multiclassing BAB/saves**: Per-class in modifiers: `fortitude: [5, {fighter: 3, wizard: 0, con: 2}]`.

8. **Speed**: Derive reduction from armor/load. Expressed as negative modifier summing to total.

9. **Synergy bonuses**: Auto-calculate unconditional synergies. Conditional ones are written by hand under `character.conditionals` (#14).

10. **Equipment-derived stats**: Core feature. Read inventory to derive AC, ACP, weapon stats, magic item bonuses. Key use case: swap equipment, all stats cascade.

11. **Spell-like abilities**: Separate top-level `character.spell-like-abilities`, keyed by source (race, template, item), not folded into `special.racial-traits`/`class-features` (which stay untyped free text) or `character.spells` (which is shaped for Vancian casters). Each source has an optional `_` default (`{cl, save}`) plus named abilities: `name: [frequency, dc: [total, {components}]]`. DC totals piggyback on the existing `cha`/`str`/etc. componentBindings + generic `[total, {mods}]` resum walk — no new calculation code needed.

12. **Racial/template traits with real effects**: `special.racial-traits` is gone, replaced by the same keyed-by-source pattern as spell-like-abilities: any key under `special` other than `feats` is a trait source (`elven`, `were-rat`, `storm-giant`, ...), each a list of `[name, effects?]` tuples using the same effects mechanism as feats (`docs/bnb-core-item-feat-effects.md`). This lets a whole source be added/removed as a unit — curing lycanthropy deletes `were-rat` without touching `elven` — and lets a trait like a storm giant's Enhanced Swimming attach a real note to `skills.swim` instead of living only as prose.

13. **Class features get the same `[name, effects?]` shape**: `special.class-features` adopted the same `TraitList` shape as #12 instead of staying free text, since class features range from purely descriptive (a fighter's bonus feats are just entries under `feats`; a cleric's Turn Undead is a name with no `effects`) to genuinely calculated (a paladin's Divine Grace adds the Charisma modifier to all three saves). Divine Grace's bonus can't be a fixed number like a feat's — it must track Charisma as it changes — so it piggybacks the reserved `cha` `componentBindings` key instead of a source-slugged one, the same trick spell-like ability DCs use (#11). `updateCalculatedFields` now re-applies component bindings once more immediately after effect propagation (step 7.6) so a `cha` key an effect just introduced converges to the live modifier within the same calculation pass, rather than needing an extra recalculation. This only covers "the current value of a `componentBindings` name" — a calculated class-feature bonus that isn't one of those seven still needs a real numeric bonus dict.

14. **Conditional modifiers**: A separate top-level `character.conditionals`, a flat record of slug → text, for a bonus or penalty that applies only in some situations and so is in no total: `dazzled-in-sunlight: -1 attack, Spot, Search`, `point-blank-shot: +1 ranged attack and damage within 30ft`. The key is the slugged name of the trait, feat, ability or item it comes from (or the start of that name: `trap-sense` for "Trap Sense +1"), which is what lets the printed sheet leave it out of its guessed Attack Options. Written by hand and never calculated: whether a trait is conditional is not inferred from its text. Kept as plain text rather than effects, since a condition ("in sunlight", "within 30ft", "vs. giants") is not something the calculator can check, and text stays easy to edit.

## General Principle

Calculate when we have the data. Trust user-entered values when we don't. Only override when we can definitively calculate the correct value.
