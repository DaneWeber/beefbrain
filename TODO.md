# Printable Sheet Review — TODO

Work order: source YAML data → YAML calculations (bnb-core) → PDF presentation (bnb-latex) → usability.
The YAML is the primary artifact; the PDFs only present it.

## 1. Source YAML data

- [x] Don: typo "Sheild" → "Shield" in prepared spells
- [x] Don: spear crit should be 20/x3 (not 19-20/x2)
- [x] Don: Spell Resistance note says "+16 (BAB 6 …)"; the check is d20 + caster level 12 + Spell Penetration 2 + Greater Spell Penetration 4 = +18
- [x] Don: Small size +1 missing from AC, touch AC, flat-footed AC (also missing in the spreadsheet)
- [x] Don: Small size +4 missing from Hide (note says "not included")
- [x] Don: Listen was 3 in the spreadsheet, now 1 — added gnome racial +2
- [x] Hibl: elf +2 Listen/Search/Spot missing (spreadsheet had them)
- [x] Hibl: Dex counted the gloves twice (hand-entered `gloves-item: 2` plus the item's `dex-enhancement: 2`) — removed the hand-entered one, Dex back to 18
- [x] Mike: Jump 9 vs 7 — not a regression; the spreadsheet's 9 is before ACP
- [x] Andy: sickle attack includes "Favored Enemy +1" (favored enemy adds damage, not attack)
- [x] Andy: Ride may be missing +2 synergy from Handle Animal (7 ranks)
- [x] Voidan: no movement (storm giant: 50 ft, swim 40 ft)
- [x] Voidan: no languages (Common, Giant)
- [x] Voidan: typo "Performm Sing"
- [x] Voidan: greatsword crit "19-20" missing "/x2"
- [x] Voidan: player shows as "Unknown" — sheets now leave it blank
- [x] Chuck/Jason/Ryan skill drops vs the spreadsheet are ACP, which the spreadsheet left out of its totals — no change needed

### Needs your decision

- [ ] Don: Spot was 3 in the spreadsheet, now 1 — source of the +2 unknown (familiar's Alertness would also add to Listen)
- [ ] Hibl: Cha is 23 = base 19 + racial 2 + cloak-enhancement 2. Spreadsheet had 22. Elves don't get racial Cha — remove the racial +2?
- [ ] Andy: three face-slot items (Pearl of Speech, Third Eye Improvisation, Third Eye Clarity) — confirm
- [ ] Andy: ranger spells have no per-day / DC / caster level
- [ ] Distributed skill points don't match available (from `--calc` warnings, distributed/available): Andy 117/119, Ben 114/104, Hibl 28/32, Jason 105/83 (Chuck and Ryan now match)
- [ ] Don: Search +2 "keen senses" (an elf trait, not gnome) — keep or remove?
- [ ] Don: Jump had +2 in the spreadsheet with no source
- [ ] Don: "Spells copied into spellbook" — move out of inventory, or keep?
- [ ] Chuck: full plate weighs 0.1 lbs. At 50 lbs he'd carry ~100 lbs with a 70 lb heavy limit (Str 7) — over his maximum load
- [ ] Chuck: BAB is now 7 (cleric 9 → 6, mystic theurge 3 → 1, both by the class tables); the spreadsheet had 8
- [x] Ben: dragon in a 5'7" form — biped or quadruped? Now `legs: 4` (×1.5 capacity)
- [ ] Oberon: no load/capacity in the YAML (now has `legs: 4`, so ×1.5 applies once added)
- [ ] Ryan: the horse container is in `_on`, so the saddle counts toward Ryan's load
- [ ] Andy/Ben: Full Attack lines are hand-written and stale — rewrite, or calculate them (Ben's is now structured, but bite 13 / claws 8 disagree with his melee lines, bite 16 / claws 14)
- [ ] Voidan: SRD storm giant spell-like abilities are 2/day chain lightning, control weather, levitate; 1/day call lightning; CL 15 — sheet has chain lightning 1/day and CL 20

## 2. YAML calculations (bnb-core)

- [x] Ryan, Ben, Hibl: ability items used `str-enhancement`-style properties, which the calculation copied in next to the hand-entered bonus (counted twice in the sources; hidden by stacking except Hibl's Dex). Converted to Andy's effect style (`[[abilities.strength, belt-enhancement: 4]]`) so each bonus comes only from its item
- [x] Formatter wrote grouped special abilities (`special.class-abilities.rogue`, Andy's ranger/rogue, Chuck's domains) as one long line; now one entry per line, each entry compact
- [ ] Formatter turns Andy's full-attack `helm: +7` into `helm: 7` and expands the routines onto several lines
- [ ] Formatter writes Hibl's `spells-per-day` in block style with quoted `"0":` keys instead of a flow map (from the old CALC-FINDINGS.md)
- [x] Template effects (Mike's were-rat forms) were overwritten with the character's own ability modifiers on every recalculation
- [x] Synergy ignored ranks written as `[n, {class: n}]` (Andy's Handle Animal → Ride, Ben/Ryan Tumble → Balance/Jump)
- [x] Synergy table included conditional synergies (Search → Survival, Spellcraft/Decipher Script → UMD, Use Rope/Escape Artist)
- [x] `know-*` skill keys weren't matched for synergy
- [x] Reduced speed used −10/−5 instead of the PHB table (50 ft → 35 ft)
- [x] An attack listing its own BAB (Ryan's lion shield) got the generic melee bonus added on top (+13 → +32)
- [x] Str penalties were multiplied for two-handed (×1.5) and off-hand (×½) damage; only bonuses are
- [x] Armor items tagged with light/medium/heavy and max-dex (Chuck, Andy, Mike, Ryan), so speed, run and Max Dex derive from them

- [x] Carrying capacity ignores size (Small ×3/4, Large ×2, Huge ×4, …) — Don is really at medium load
- [x] Carrying capacity ignores quadrupeds (×1.5) — Ben, Oberon
- [x] Carrying capacity for STR 30+ doubles per 10 points instead of ×4
- [x] Max Dex is never calculated (armor max Dex, load max Dex) — blank on 10 of 11 sheets
- [x] Run is not calculated: missing for most characters, stale after load/armor reduce speed (Runa shows 120 at speed 20), should be ×3 in heavy armor/heavy load
- [x] YAML on disk disagrees with the PDF (e.g. Jason speed 30 in YAML, 20 on the sheet) — recalc and save the YAML

## 3. PDF presentation (bnb-latex)

- [x] "Lift over head" shows 2× heavy load; lift over head = heavy load, 2× = lift off ground
- [x] Weapon names lose "+": "Sickle 1 Solo", "Holy Sling 1", "Horned Helm 1"
- [x] Title-casing of names: "Bow Of The Wintermoon"
- [x] "Hit Dice 12 d4" → "12d4"
- [x] Unknown player rendered as "Unknown" in title and sidebar
- [x] Face-slot ⚠️ has no explanation
- [x] Hide Max Dex row when there's nothing to show (after calculation fix)
- [x] Hide Run row when there's nothing to show (after calculation fix)

## 4. Usability

### Quick reference
- [ ] Include every skill usable untrained (Listen, Spot, Search, Sense Motive, …) plus trained skills with ranks
- [ ] Add current HP / nonlethal / temp HP tracking
- [ ] Add charge boxes for limited-use items and abilities (x/day, wand charges)
- [ ] Add ammunition counts (e.g. Andy's arrows)
- [ ] "Options → Attack" lists feat names without effects; show the effect or drop it
- [ ] Sneak Attack shown twice (Special and Attack)
- [ ] One row per defensive note instead of run-on bullet paragraphs
- [ ] Long skill names wrap under their icon ("Knowledge Local Dragonvale", "Know Dungeoneering")
- [ ] Spell level order: quick reference 6th→0, detailed 0→6th — pick one

### Detailed
- [ ] Hide "w/o AC Penalty" column when ACP is 0
- [ ] Weapon "Sources" columns empty for some weapons; squeezes weapon names
- [ ] Print blanks instead of "Unknown" for description fields
- [ ] Racial traits render as a run-on block with bullets mid-sentence
- [ ] Add a section for familiars, animal companions, mounts

### Spell tracking (separate sheet)
- [ ] Move spell slot / prepared / expended tracking to its own sheet; pre-fill total slots; only list levels the character can cast

### Print
- [ ] Source text 6pt and footer 5pt — check legibility on paper
- [ ] Printer-friendly option (less background fill)
- [ ] Put data version/date in footer to spot stale printouts (footer already shows bnb-latex version and generation date; nothing identifies the YAML's version)

## 5. Cleanup

### Delete
- [x] `docs/bnb-latex-roadmap.md` — plan fully implemented, and its details are now wrong (Jest, `pdflatex`, modules that never existed)
- [x] `SKILL-POINTS-RESTRUCTURE.md` — historical record of a finished migration; its script is already gone
- [x] `reference_material/beefy_boys_spreadsheets/yaml/CALC-FINDINGS.md` — one-time bug report against YAMLs that have since moved; nearly all fixed (open leftover moved to section 2 below)
- [x] `reference_material/beefy_boys_spreadsheets/yaml/npc-runa.yaml` — superseded by `data/parties/beefy-boys/runa-frostwhisper.bnb.yaml`
- [x] `scripts/populate-aura-data.js` — one-off, already applied to `dm/item-metadata.yaml`; nothing runs it. It's the only user of the root `js-yaml` devDependency, so drop that too
- [x] `init-update.sh` — unused; the DevContainer's pnpm-store feature and `.tool-versions` replace it
- [x] bnb-core commit/release tooling nobody runs: `commitlint.config.js`, the `commit`/`commitlint`/`release` scripts, the `config.commitizen` block, and the `@commitlint/*`, `commitizen`, `cz-conventional-changelog`, `semantic-release` devDependencies
- [x] bnb-web SvelteKit scaffold: `src/routes/demo/` and `src/lib/vitest-examples/`, and `src/lib/index.ts` (scaffold comment only). `Welcome.svelte.spec.ts` is the only `client`-project test, so also drop `test:browser` from `test:e2e` (or set `passWithNoTests`), or CI breaks
- [x] `packages/bnb-web/src/lib/paraglide/` — untracked, gitignored leftover from an i18n experiment; nothing imports it (local `rm -rf` only)
- [x] `packages/bnb-web/.npmrc` (`engine-strict=true`) — bnb-web has no `engines` field, and pnpm reads the workspace-root `.npmrc`; move it to the root if strictness matters. pnpm wasn't reading it at all; now `engineStrict: true` in `pnpm-workspace.yaml`
- [x] `packages/bnb-ext/.vscodeignore` entries for files that don't exist (`.eslintrc.cjs`, `.eslintignore`, `tsup.config.ts`, `jest.config.js`, `test-fixtures/**`). Also fixed `.yarn.vscode/**` → `.vscode/**` and excluded `esbuild.mjs`/`eslint.config.mjs`, which were shipping in the VSIX
- [x] `packages/bnb-core/.editorconfig` — near-duplicate of the root file, but its `root = true` hides the root one; fold its indent rule into the root file first (now `[packages/bnb-core/**.{js,py,md}]` in the root file, so bnb-web's tabs aren't affected)
- [x] Dead code in `bnb-core/src/updateCalculatedFields.ts`: the no-op "over-prepared … for now just note it" loop (~line 1840; `getSpellcastingIssues` now does this) and the `propagateBabToAttacks removed` tombstone comment (~line 1344)

### Fix
- [x] Root `pnpm format` runs `format:fix`, so `test.yml`'s "Check formatting" step can never fail and `make check` rewrites files; CI should call `pnpm format:check` (`test.yml` and `make check` now do)
- [x] `.github/workflows/test.yml` duplicates bnb-core coverage and the codecov upload from `bnb-core-prs.yml`. Don't delete it outright: it's the only workflow that runs bnb-web's unit tests, lint, and format (dropped its coverage and codecov steps)
- [x] `getSpellcastingIssues` (prepared-over-slots warnings) isn't shown by the CLI or web app (now a `Warning:` from `--calc`/`--write`, and a banner on the character page)
- [x] bnb-web pages show the stored YAML without recalculating; `loadCharacterWithValidation` is exported but never called (pages now recalculate on load, falling back to stored values on error; removed the unused function)
- [x] `SCHEMA-GUIDE.md` doesn't document `componentBindings`, `oneOf`, or `additionalChildren`, and the schema's `functions`/`lookupTables` are never read by the engine (documented all three; the unread `functions`/`lookupTables`/`conditionalComponents` are noted under Schema Version)
- [ ] bnb-web special attacks: `StreamlinedSheet.svelte` and `DetailedSheet.svelte` print `combat.special-attacks` entries with `v.join(', ')`, so Ben's `dc: [19, {...}]` shows as `[object Object]`; format them as bnb-latex's `formatDetail` does ("DC 19"). Also show the full-attack mismatch warnings (`findFullAttackMismatches`) next to the spellcasting banner on the character page
