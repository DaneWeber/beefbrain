# bnb-web

> Web interface for BeefBrain character management

**Status**: 🚧 Working prototype

## Overview

A SvelteKit web application for viewing and managing TTRPG characters stored in YAML files. Provides multiple views optimized for different use cases (streamlined for gameplay, detailed for planning, DM-only tools). Character data goes through bnb-core (validation, calculation, compact YAML) and bnb-latex (LaTeX/PDF sheets).

## Features

### ✅ Implemented

- **Parties**: Characters live in `data/parties/<party>/`; the home page lists parties and a nav switcher moves between them
- **Character List**: Browse the characters in the selected party
- **Character Sheets**:
  - Streamlined view (combat-focused)
  - Detailed view (complete stats)
  - Skill-point mismatch warning from bnb-core
  - LaTeX and PDF downloads for every bnb-latex template
- **Inventory Management**:
  - View character equipment
  - Edit a magic item's name/effects, or move it between inventory locations (equip/unequip);
    saving writes compact YAML and recalculates derived fields with bnb-core
  - CSV export for spreadsheet analysis
  - Weight/value calculations
- **DM Tools**:
  - Loot metadata management
  - Campaign item tracking
  - DM inventory editing (local Node server only): add items to any character, edit or move them
    (including to another character), change item IDs, and assign IDs to rows that lack one
- **GitHub Pages**: read-only static build (see below)
- **Responsive Design**: Works on desktop and mobile

### 📋 Planned (Key Features)

**Editing & Git Integration:**

- Broader in-browser editing (abilities, skills, feats) with YAML export for version control
- File upload/download (Git-friendly workflows)
- Inline validation feedback beyond the skill-point warning

**Live Gameplay:**

- Temporary effect system (buff spells, wild shape, conditions)
- Real-time stat updates during gameplay

**Campaign Management:**

- GUID-based sharing (DM view + individual player views)
- Player-specific visibility controls

**Advanced:**

- Schema selection (D&D 3.5e vs M&M 3e)
- Mobile-optimized gameplay interface

## Development

### Quick Start

```bash
# From repository root
pnpm dev

# Or from package directory
cd packages/bnb-web
pnpm dev
```

Dev server runs at `http://localhost:5173` (accessible from host machine in dev container)

### Character data

Characters are read from one directory per party:

```
data/parties/
├── beefy-boys/
│   ├── dm/
│   │   └── item-metadata.yaml
│   ├── andy-black-stag.bnb.yaml
│   ├── ryan-landorf.bnb.yaml
│   └── ...
└── brainy-boys/
    └── voidan.bnb.yaml
```

Each directory name is the party slug (`/parties/beefy-boys`), and each file name minus its
`.bnb.yaml` / `.yaml` extension is the character slug. Set `BNB_PARTIES_DIR` to read parties from
somewhere else (the test suites use this to point at fixtures).

### DM metadata

`dm/item-metadata.yaml` holds the DM-only enrichment for a party's inventory (true descriptions,
market values, auras, origins, notes). Characters reference it by the numeric item ID in position 4
of each inventory row, and those IDs are only unique **within** a party — so each party keeps its
own file and never sees another party's notes. A party without one simply has no enrichment.

Rows that hold something other than an ID there (an unconverted `4200 gp` price, say) cannot be
linked to metadata. The DM inventory view shows a dash instead of an ID for those rows and warns
which characters they belong to, so the gap is visible rather than silent. Its **Assign IDs** button
gives each such row the next free ID and moves the price into that item's metadata `marketValue`.

A **standard item** (silver arrows, a belt of giant strength +2) can be defined once under
`templates:` in `item-metadata.yaml` (key → `description`, `marketValue`, `auraStrength`,
`auraType`). An ID's entry then needs only `template: <key>` plus its own `origin` and `dmNotes`;
fields the entry also writes override the template. In the DM editor, pick a standard item (or
create one from the current item) and editing its shared fields updates every ID that uses it.

The DM inventory lists every inventory location, not only the carried ones in `_on`, and on the
Node server each row can be edited by clicking it (the editor opens under the row and Esc cancels;
`POST /parties/<party>/dm/inventory`). Edits write the character YAML (recalculated, as with sheet edits) and `item-metadata.yaml`; commit both. To keep
IDs safe:

- An ID used by another row anywhere in the party is refused.
- An ID that only has metadata (no row points at it) asks first, then links the item to those
  notes as they are. The item's previous notes stay on file, unattached.
- Changing an ID to a free one moves its notes to the new ID.
- New IDs start after `nextId`, every row ID, and every metadata ID, so orphaned notes are never
  reused by accident.
- Every file is rendered and validated before any is written, an edit to a row that changed on disk
  since the page loaded is refused, a metadata file that won't parse is never overwritten, and
  writes to one party run one at a time.

### Project Structure

```
src/
├── routes/
│   ├── +layout.svelte            # Nav + party switcher
│   ├── +page.svelte              # Party list
│   ├── parties/
│   │   └── [party]/
│   │       ├── +page.svelte          # Character list for one party
│   │       ├── characters/
│   │       │   └── [slug]/
│   │       │       ├── +page.svelte      # Individual character
│   │       │       ├── inventory/        # POST: edit/move magic items
│   │       │       ├── latex/            # GET: .tex download
│   │       │       └── pdf/              # GET: .pdf download
│   │       └── dm/                       # DM-only pages
│   │           └── inventory/            # POST: add/edit items, change or assign IDs
│   └── demo/                     # SvelteKit scaffold leftovers
├── lib/
│   ├── components/               # Reusable components
│   │   ├── StreamlinedSheet.svelte
│   │   ├── DetailedSheet.svelte
│   │   ├── InventorySection.svelte
│   │   ├── InventorySpreadsheet.svelte
│   │   └── InventoryItemEditor.svelte
│   ├── server/                   # Server-side modules
│   │   ├── characters.ts         # Character loading, saving, LaTeX/PDF
│   │   ├── parties.ts            # Party directory resolution + per-party write lock
│   │   ├── dmMetadata.ts         # DM metadata
│   │   └── dmInventory.ts        # DM inventory edits and item ID rules
│   ├── format.ts                 # Display formatting
│   ├── inventory.ts              # Inventory logic
│   ├── skillCategories.ts        # Skill grouping for the sheets
│   └── csvExport.ts              # CSV generation
└── app.html                      # HTML template
```

## Testing

### Unit Tests (Vitest, node environment)

```bash
pnpm test:unit        # Run once — no browser required
pnpm test:dev         # Watch mode
```

Matches `src/**/*.{test,spec}.{js,ts}` and runs the `server` Vitest project. This is
what the root `pnpm test` runs on every PR, so it stays browser-free and fast.

### Component Tests (Vitest browser mode, Chromium)

```bash
pnpm test:e2e:install # One-time: playwright install --with-deps chromium
pnpm test:browser     # Run once
```

Matches `src/**/*.svelte.{test,spec}.{js,ts}` and runs the `client` Vitest project,
which renders components in a real headless Chromium via the Playwright provider.
Kept out of `test:unit` so it only runs where a browser is installed.

There are no component tests yet, so `pnpm test:browser` exits with "No test files
found" until the first one is added; it isn't part of `test:e2e` or CI.

**Needs**: Component tests for the sheet views

### E2E Tests (Playwright)

```bash
pnpm test:e2e         # All e2e tests
```

Matches `**/*.e2e.{ts,js}`.

It does _not_ build `bnb-core` and `bnb-latex` -- the caller does, so that the
root `pnpm test:e2e` can build them once and run this suite alongside bnb-ext's
without the two rebuilds colliding. Run `pnpm test:e2e:build` (here, or from the
root) first if their `dist/` may be stale. The `test:e2e:headed`, `:debug`, and
`:ui` variants still build both, since they only ever run on their own.

Suites: `live-editing`, `pdf-export`, `dm-metadata` (under `routes/parties/[party]/…`) and
`party-switching`.

### Run All Tests

```bash
pnpm test:all  # Unit tests + component tests (once there are any) + e2e tests
```

Note that `pnpm test` (and the root `pnpm test`) runs only the browser-free unit
tests.

## Building

```bash
pnpm build       # Build for production
pnpm preview     # Preview production build
```

## GitHub Pages

The app has a Pages build mode that prerenders the repository's `data/parties` content. The normal
build still uses the Node adapter; Pages uses the static adapter:

```bash
GITHUB_PAGES=true BNB_READ_ONLY=true BASE_PATH=/beefbrain pnpm --filter bnb-web build
```

`.github/workflows/bnb-web-pages.yml` uses GitHub's official Pages artifact actions to publish
`main`. Pull requests run the same static build and retain it as a downloadable workflow artifact
for 14 days.

GitHub Pages cannot run the Node endpoints. Pages builds are therefore read-only: browsing, view
switching, DM tables, CSV export, and printing work, while inventory persistence and server-generated
LaTeX/PDF downloads remain available only from the Node deployment.

GitHub's official `actions/deploy-pages` action has a PR-preview input, but GitHub currently marks it
private alpha and unavailable to the public. Consequently, Actions-based Pages publishing cannot
provide simultaneous live environments for individual PRs yet. Enabling live ephemeral URLs later
will require GitHub to release that feature or using a separate preview hosting service.

## Planned Architecture for Key Features

### GUID-Based Character Sharing (Static Site)

**Approach**: Client-side only, no backend required

```
Campaign Structure:
/data/
  ├── campaign-abc123.json          # Campaign metadata + GUID mappings
  ├── character-guid1.yaml          # Character files
  ├── character-guid2.yaml
  └── inventory-shared.yaml         # Shared party inventory

URL Structure:
- /dm/abc123                        # DM view (all characters + full inventory)
- /character/guid1                  # Player view (single character)
- /character/guid2                  # Another player's view

GUID Generation:
- Generate at "export campaign" time
- Store GUID→character mappings in campaign JSON
- GUIDs are v4 UUIDs (cryptographically random)
- No server = no brute force attacks possible
```

**Implementation**:

- SvelteKit static adapter (prerendered or SPA mode)
- Campaign files stored in `static/campaigns/` or loaded dynamically
- Route params `[guid]` load appropriate character data
- No authentication needed (security through obscurity + random GUIDs)

### Temporary Effects System

**Approach**: Client-side effect application with bnb-core integration

```typescript
// Effect definition
interface Effect {
	id: string;
	name: string;
	description: string;
	modifiers: {
		[stat: string]: number; // e.g., { strength: 4, attack: 2 }
	};
	duration?: {
		type: 'rounds' | 'minutes' | 'hours';
		value: number;
	};
	category: 'spell' | 'ability' | 'condition' | 'equipment';
}

// Common buff presets
const COMMON_BUFFS: Effect[] = [
	{
		id: 'bulls-strength',
		name: "Bull's Strength",
		modifiers: { strength: 4 },
		duration: { type: 'minutes', value: 10 }
	},
	{
		id: 'wild-shape-polar-bear',
		name: 'Wild Shape: Polar Bear',
		modifiers: {
			strength: 16, // Replace base
			dexterity: -2,
			constitution: 8,
			naturalArmor: 5
			// ... full stat replacement
		}
	}
];

// Application
function applyEffect(character: Character, effect: Effect): Character {
	// Clone character data
	const modified = { ...character };

	// Apply modifiers
	for (const [stat, value] of Object.entries(effect.modifiers)) {
		// Use bnb-core to recalculate derived stats
		// This needs bnb-core API: applyModifier()
	}

	return modified;
}
```

**Storage**:

- Active effects stored in browser localStorage (per-session)
- Effects NOT saved to YAML (temporary by definition)
- Option to "make permanent" by adding to character YAML

## Next Steps (Priority Order)

### Phase 1: Foundation 🚧

1. **Validation feedback** in UI
   - Inline error messages
   - Field-level validation hints
2. **Component tests** for the character sheets

### Phase 2: In-Browser Editing & YAML Export 📝

3. **Character editing UI**
   - Edit ability scores, skills, feats, etc.
   - Form validation with real-time feedback
   - Undo/redo functionality
4. **YAML file download/export**
   - Export edited character as `.yaml` file
   - Preserve formatting and comments
   - Ready for Git commit
5. **File upload functionality**
   - Drag-and-drop YAML upload
   - Multi-file upload for campaign management
6. **Inventory management**
   - Remove items (adding and editing are done, in the DM view)
   - Bulk operations (sort, filter, search)

### Phase 3: Live Gameplay Features ⚔️

7. **Temporary effects system**
   - Create effect templates (buffs, debuffs, conditions)
   - Toggle effects on/off for characters
   - Effect presets for common spells:
     - Bull's Strength, Cat's Grace, etc.
     - Bless, Prayer, Haste
     - Druid wild shape forms (e.g., Polar Bear)
   - Custom effect builder
   - Effect duration tracking (rounds/minutes/hours)
   - Show active effects on character sheet
8. **Live calculation preview**
   - Real-time stat updates as effects are toggled
   - "Before/After" comparison view
   - Calculation breakdown tooltips
9. **Combat-focused quick view**
   - Initiative tracker integration
   - HP tracking with temporary HP
   - Condition markers (prone, stunned, etc.)

### Phase 4: Multi-User & Campaign Management 🎲

10. **GUID-based character access**
    - Generate unique GUIDs for each character
    - Generate unique GUID for DM view (all characters + full inventory)
    - Static site with client-side routing (no auth required)
    - URL structure: `/character/<guid>`, `/dm/<campaign-guid>`
11. **Player-specific views**
    - Player sees only their character(s)
    - Player sees shared party inventory (player knowledge)
    - DM sees all characters + DM-only notes/items
    - Configurable visibility per item/note
12. **Shareable links**
    - Copy link to clipboard for easy sharing
    - QR code generation for mobile access
    - Bookmark-friendly URLs
13. **Campaign data management**
    - Export entire party (all characters + metadata)
    - Import party from ZIP/folder

### Phase 5: Polish & Production 🚀

14. **Performance optimization**
    - Lazy loading for large campaigns
    - Virtual scrolling for long item lists
    - Optimistic UI updates
15. **Enhanced mobile experience**
    - Touch-optimized controls for effects/inventory
    - Swipe gestures for common actions
    - Offline support with service workers
16. **Advanced features**
    - Schema selection UI (D&D 3.5e / M&M 3e)
    - Character comparison view
    - Search across all characters in a party
17. **Production polish**
    - SEO and meta tags
    - Error tracking

## Tech Stack

- **SvelteKit**: Web framework
- **TypeScript**: Type safety
- **Vite**: Build tool
- **Vitest**: Unit testing
- **Playwright**: E2E testing
- **ESLint + Prettier**: Code quality

## Contributing

When adding features:

1. Use bnb-core for all character data operations
2. Add component tests with Vitest
3. Add e2e tests for workflows with Playwright
4. Follow existing component patterns
5. Test on both desktop and mobile

## License

MIT
