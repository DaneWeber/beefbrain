# bnb-core

> Core library for BeefBrain - TTRPG character calculation and validation

## Overview

The foundation of the BeefBrain ecosystem. This TypeScript library handles validation, automatic calculation, and formatting of YAML character data files for tabletop RPG systems.

**Status**: ✅ Core functionality complete and well-tested (200 tests)

## Features

### ✅ Implemented

- **YAML validation**: Checks that files parse as YAML (no schema validation yet)
- **Automatic calculations**: Computes derived fields like ability modifiers using game system rules
- **YAML formatting**: Outputs compact, human-readable YAML with consistent styling
- **D&D 3.5e support**: Complete calculation engine for D&D 3.5 edition
- **Type safety**: Full TypeScript type definitions for character data
- **Schema system**: Extensible schema framework for game system definitions
- **Minimal dependencies**: Two runtime dependencies (`yaml`, `mathjs`)

### 🚧 In Progress

- M&M 3e: a schema exists, but `updateCalculatedFields` always uses the D&D 3.5 schema
- Enhanced validation error messages with field paths

### 📋 Planned

- Modifier/template application API (apply effects to characters)
- Performance optimization for large files
- Additional game system support
- Calculation debugging/tracing mode

## Installation

```bash
pnpm add bnb-core
```

## Usage

```typescript
import {
  validateBeefBrainData,
  updateCalculatedFields,
  dataToCompactYAML,
  getSpellSaveDc,
  getSpellcastingIssues,
} from 'bnb-core'

// Validate a YAML string
const yamlContent = `---
character:
  name: Gimli
  abilities:
    strength: [16, {str: 3}]
`

if (validateBeefBrainData(yamlContent)) {
  console.log('Valid character data!')
}

// Calculate derived fields
const updated = updateCalculatedFields(yamlContent)
console.log(updated) // YAML with all calculated fields

// Format to compact YAML
const data = { character: { name: 'Gimli' } }
const formatted = dataToCompactYAML(data)

// Derive a spell's save DC from its caster and metadata
const spellcaster = {
  abilities: { intelligence: [18, { int: 4 }] },
  spells: {
    _: { 'dc-modifiers': [[1, 'spell-focus', { school: 'evocation' }]] },
    wizard: { casting: ['arcane', 'prepared', 'int'] },
  },
}
const fireballDc = getSpellSaveDc(spellcaster, 'wizard', 3, {
  name: 'fireball',
  school: 'evocation',
  descriptors: ['fire'],
})

// Report prepared/used slot overages without mutating the character
const spellcastingIssues = getSpellcastingIssues(spellcaster)
```

## API Reference

### `validateBeefBrainData(yaml: string): boolean`

Returns whether the string parses as YAML. It does not check the content against a schema.

### `updateCalculatedFields(yaml: string): string`

Calculates all derived fields and returns formatted YAML.

### `addExpectedFields(yaml: string): string`

Adds expected fields that are missing, without changing any values that are
already present. Currently this adds, for D&D 3.5 characters:

- `skills._acp`, the armor check penalty (moved from the legacy
  `combat.defense.acp` if present, otherwise `[0]`)
- every core skill that isn't listed (a specialization such as `craft-traps`
  or `know-arcana` counts as listing it), populated with its key ability
  modifier plus `acp` for armor-penalty skills (doubled for swim).
  Trained-only skills are added as `[.nan, {<ability>: N, not-trained: .nan}]`.
- on skills that are already listed (including specializations such as
  `knowledge-nature`): a forgotten `acp` on armor-penalty skills, and a
  forgotten `not-trained: .nan` on trained-only skills without ranks. The
  skill's total is re-summed when either is added.

Run `updateCalculatedFields` afterwards to derive `_acp` from equipment and
load and to fill in other derived components.

### Armor check penalty

ACP only affects skills, so it lives at `character.skills._acp` as
`[total, {sources}]`, e.g. `_acp: [-4, {armor: -2, shield: -2}]` or
`_acp: [-3, medium-load: -3]`. `updateCalculatedFields` sets it to the worse
of armor + shield ACP and load ACP, then copies it into every skill's `acp`
component (doubled for swim). An `_acp` it can't derive from the inventory is
left as written. Files that still have the old `combat.defense.acp` are
migrated automatically. (`max-dex` stays under `combat.defense`, since it only
affects AC.)

### `dataToCompactYAML(data: BeefBrainData): string`

Converts JavaScript object to compact YAML format.

### `getSpellSaveDc(character, caster, spellLevel, metadata): SpellSaveDcResult`

Derives a D&D 3.5e spell save DC from the caster's casting ability and matching
conditional modifiers such as Spell Focus or a gnome's illusion affinity.

### `getSpellcastingIssues(character): SpellcastingIssue[]`

Reports prepared-spell and used-slot counts that exceed the corresponding
slots. It does not alter player-authored spell choices or usage.

## Testing

Comprehensive Vitest suite (200 tests):

```bash
pnpm test          # Run once
pnpm test:watch    # Watch mode
pnpm test:coverage # With coverage report
```

Test coverage includes:

- Validation logic
- Ability score calculations
- Skill bonus calculations (including synergies, class skills)
- Saving throw calculations
- Combat stat calculations (AC, initiative, attacks)
- Magic item bonuses
- Equipment-derived stats
- Integration tests with example character files (`src/examples/`)

## Schema System

Schemas define game system rules in JSON format. See [SCHEMA-GUIDE.md](schema/SCHEMA-GUIDE.md) for complete documentation on the schema format, formula syntax, and validation rules.

### Supported Systems

- **D&D 3.5e**: `schema/dnd35/` (complete)
- **M&M 3e**: `schema/mnm3/` (schema only; not yet used for calculation)

### Adding a New Game System

To add support for a new TTRPG system:

1. Create a schema file in `schema/<system-name>/`
2. Define types, validations, and calculation formulas
3. Create example character files
4. Add integration tests
5. See [SCHEMA-GUIDE.md](schema/SCHEMA-GUIDE.md#adding-a-new-game-system) for detailed step-by-step instructions

### How Schemas Work

Schemas consist of three parts:

- **Type Definitions**: The structure of character data (abilities, skills, combat, etc.)
- **Validations**: Rules for what values are allowed (min/max ranges, specific values)
- **Calculations**: Automatic computation of derived fields using mathematical formulas

Example calculation (D&D 3.5e ability modifier):

```json
"AbilityModifier": {
  "type": "number",
  "calculation": {
    "formula": "floor((score - 10) / 2)",
    "variables": {
      "score": "parent[0]"
    }
  }
}
```

Formulas use [Math.js](https://mathjs.org/) for safe, sandboxed evaluation with support for:

- Arithmetic operations: `+`, `-`, `*`, `/`, `^`, `%`
- Comparisons: `==`, `!=`, `<`, `>`, `<=`, `>=`
- Logical operators: `and`, `or`, `not`
- Built-in functions: `floor()`, `ceil()`, `sum()`, `max()`, `min()`, etc.
- Variable references using jq-style paths

## Development

```bash
pnpm build         # Build once
pnpm build:watch   # Build on changes
pnpm test:watch    # Test on changes
pnpm lint          # Check code style
pnpm format        # Check formatting
pnpm format:fix    # Format code
```

## Used By

- [bnb-cli](../bnb-cli/README.md) - Command-line tool
- [bnb-latex](../bnb-latex/README.md) - LaTeX/PDF character sheets
- [bnb-web](../bnb-web/README.md) - Web application
- [bnb-ext](../bnb-ext/README.md) - VS Code extension

## Next Steps

1. Complete M&M 3e support (select the schema per file instead of always `dnd35-character`)
2. Improve validation error messages with specific field paths
3. Add modifier application API (`applyModifier`, `applyTemplate`)
4. Document calculation formulas and rules
5. Performance profiling and optimization
6. Add calculation debugging/tracing mode

## License

MIT
