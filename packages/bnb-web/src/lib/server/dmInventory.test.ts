import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import {
	addInventoryItem,
	assignMissingItemIds,
	bulkUpdateInventoryItems,
	listAllItemTags,
	updateInventoryItem,
	type ItemInput,
	type ItemRef
} from './dmInventory';
import { emptyItemMetadata, type DMMetadata, type ItemMetadata } from './dmMetadata';
import { itemEditLines, splitItem } from 'bnb-core/items';

const SOURCE_PARTY = join(
	fileURLToPath(new URL('.', import.meta.url)),
	'../../../../../data/parties/beefy-boys'
);
// Runa's fixture is frozen from before IDs were assigned: her rows still carry
// prices where the ID belongs. Landorf's live rows all carry IDs.
const FIXTURES = fileURLToPath(new URL('../../../tests/fixtures', import.meta.url));
const PARTY = 'test-party';
const FILES = ['ryan-landorf.bnb.yaml', 'runa-frostwhisper.bnb.yaml'];
const SOURCES: Record<string, string> = {
	'ryan-landorf.bnb.yaml': SOURCE_PARTY,
	'runa-frostwhisper.bnb.yaml': FIXTURES
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

describe.sequential('DM inventory editing', () => {
	let partiesRoot = '';
	let partyRoot = '';
	let previousPartiesDir: string | undefined;

	async function readCharacter(slug: string): Promise<Json> {
		return yaml.load(await readFile(join(partyRoot, `${slug}.bnb.yaml`), 'utf-8')) as Json;
	}
	async function readMetadata(): Promise<DMMetadata> {
		return yaml.load(
			await readFile(join(partyRoot, 'dm', 'item-metadata.yaml'), 'utf-8')
		) as DMMetadata;
	}
	async function snapshotFiles(): Promise<string[]> {
		return Promise.all(
			[...FILES, 'dm/item-metadata.yaml'].map((file) => readFile(join(partyRoot, file), 'utf-8'))
		);
	}
	/** Row IDs across the party, to prove no edit ever duplicates one. */
	async function allRowIds(): Promise<number[]> {
		const ids: number[] = [];
		for (const slug of ['ryan-landorf', 'runa-frostwhisper']) {
			const inventory = (await readCharacter(slug)).character.inventory;
			for (const [key, rows] of Object.entries(inventory)) {
				if (key.startsWith('_') || !Array.isArray(rows)) continue;
				for (const row of rows)
					if (Array.isArray(row) && typeof row[4] === 'number') ids.push(row[4]);
			}
		}
		return ids;
	}
	function item(overrides: Partial<ItemInput> = {}): ItemInput {
		return {
			slug: 'ryan-landorf',
			location: 'pack',
			id: null,
			name: 'Wand of Magic Missile',
			quantity: 1,
			category: 'wand',
			weight: '0.1',
			tags: ['magic'],
			details: 'charges: 37',
			...overrides
		};
	}
	const meta = (overrides = {}) => ({ ...emptyItemMetadata(), description: 'Wand', ...overrides });

	beforeAll(async () => {
		partiesRoot = await mkdtemp(join(tmpdir(), 'bnb-web-dm-inventory-'));
		partyRoot = join(partiesRoot, PARTY);
		previousPartiesDir = process.env.BNB_PARTIES_DIR;
		process.env.BNB_PARTIES_DIR = partiesRoot;
	});

	beforeEach(async () => {
		// Fresh copies each time, so the repository's YAML is never rewritten.
		await rm(partyRoot, { recursive: true, force: true });
		await mkdir(join(partyRoot, 'dm'), { recursive: true });
		for (const file of FILES) await copyFile(join(SOURCES[file], file), join(partyRoot, file));
		await copyFile(
			join(SOURCE_PARTY, 'dm', 'item-metadata.yaml'),
			join(partyRoot, 'dm', 'item-metadata.yaml')
		);
	});

	afterAll(async () => {
		if (previousPartiesDir === undefined) delete process.env.BNB_PARTIES_DIR;
		else process.env.BNB_PARTIES_DIR = previousPartiesDir;
		await rm(partiesRoot, { recursive: true, force: true });
	});

	describe('assigning missing IDs', () => {
		it('gives every unlinked row a fresh, unique ID and keeps its price as the market value', async () => {
			const before = await readMetadata();
			const { assigned } = await assignMissingItemIds(PARTY);

			const runa = (await readCharacter('runa-frostwhisper')).character.inventory;
			expect(assigned.length).toBeGreaterThan(0);
			expect(runa.equipped.every((row: unknown[]) => typeof row[4] === 'number')).toBe(true);

			// Starts past both the counter and every existing metadata entry.
			const firstId = Math.max(
				before.nextId,
				...Object.keys(before.items).map((id) => Number(id) + 1)
			);
			expect(assigned[0].id).toBe(firstId);

			const ids = await allRowIds();
			expect(new Set(ids).size).toBe(ids.length);

			const metadata = await readMetadata();
			const breastplate = runa.equipped.find(
				(row: unknown[]) => row[0] === 'Mithril Breastplate MW'
			);
			expect(metadata.items[breastplate[4]]).toMatchObject({
				description: 'Mithril Breastplate MW',
				marketValue: 4200
			});
			expect(metadata.nextId).toBe(firstId + assigned.length);
			// Existing notes are untouched.
			expect(metadata.items[209]).toEqual(before.items[209]);
		});

		it('does nothing the second time', async () => {
			await assignMissingItemIds(PARTY);
			const files = await snapshotFiles();
			expect((await assignMissingItemIds(PARTY)).assigned).toEqual([]);
			expect(await snapshotFiles()).toEqual(files);
		});
	});

	describe('standard items', () => {
		it('stores shared fields once and lets several IDs point at them', async () => {
			const arrows = (id: number | null, origin: string) =>
				addInventoryItem(PARTY, {
					item: item({ name: 'Silver Arrow', category: 'ammo', tags: [], details: '', id }),
					metadata: meta({ description: 'Arrows', marketValue: 2, origin }),
					templateKey: 'silver-arrow'
				});
			const first = await arrows(null, 'Crypt');
			const second = await arrows(null, 'Shop');

			const metadata = await readMetadata();
			expect(metadata.templates['silver-arrow']).toMatchObject({
				description: 'Arrows',
				marketValue: 2
			});
			expect(metadata.items[first.id]).toEqual({
				template: 'silver-arrow',
				origin: 'Crypt',
				dmNotes: ''
			});
			expect(metadata.items[second.id]).toMatchObject({ origin: 'Shop' });
			expect(Object.keys(metadata.templates)).toEqual(['silver-arrow']);
		});

		it('changes every user when the standard item is edited, and rejects bad keys', async () => {
			const { id } = await addInventoryItem(PARTY, {
				item: item(),
				metadata: meta({ marketValue: 5 }),
				templateKey: 'wand'
			});
			await expect(
				addInventoryItem(PARTY, { item: item(), metadata: meta(), templateKey: 'Bad Key' })
			).rejects.toThrow(/lower-case/);
			expect((await readMetadata()).templates.wand.marketValue).toBe(5);

			const row = (await readCharacter('ryan-landorf')).character.inventory.pack.findIndex(
				(r: unknown[]) => r[4] === id
			);
			await updateInventoryItem(
				PARTY,
				{ slug: 'ryan-landorf', location: 'pack', index: row, id, name: 'Wand of Magic Missile' },
				{ item: item({ id }), metadata: meta({ marketValue: 9 }), templateKey: 'wand' }
			);
			expect((await readMetadata()).templates.wand.marketValue).toBe(9);
		});
	});

	describe('adding items', () => {
		it('adds a row with the next free ID, its props, and DM notes', async () => {
			const result = await addInventoryItem(PARTY, {
				item: item(),
				metadata: meta({ marketValue: 750, auraStrength: 'faint', auraType: 'evocation' })
			});

			const pack = (await readCharacter('ryan-landorf')).character.inventory.pack;
			const added = pack.find((row: unknown[]) => row[4] === result.id);
			expect(added).toEqual([
				'Wand of Magic Missile',
				1,
				'wand',
				'0.1 lbs',
				result.id,
				{ charges: 37 },
				['magic']
			]);
			expect((await readMetadata()).items[result.id]).toMatchObject({
				marketValue: 750,
				auraType: 'evocation'
			});
		});

		it('creates a new location when asked', async () => {
			await addInventoryItem(PARTY, { item: item({ location: 'saddlebags' }), metadata: meta() });
			const inventory = (await readCharacter('ryan-landorf')).character.inventory;
			expect(inventory.saddlebags).toHaveLength(1);
		});

		it('refuses an ID another row already uses, without writing anything', async () => {
			const files = await snapshotFiles();
			await expect(
				addInventoryItem(PARTY, { item: item({ id: 209 }), metadata: meta() })
			).rejects.toMatchObject({ status: 409, code: 'duplicate-id' });
			expect(await snapshotFiles()).toEqual(files);
		});

		it('rejects bad input without writing anything', async () => {
			const files = await snapshotFiles();
			for (const bad of [
				item({ name: '  ' }),
				item({ quantity: -1 }),
				item({ weight: 'heavy' }),
				item({ id: 0 }),
				item({ location: 'Bag Of Holding' }),
				item({ location: 'money' }),
				item({ details: 'no colon here' }),
				item({ slug: 'nobody' })
			]) {
				await expect(addInventoryItem(PARTY, { item: bad, metadata: meta() })).rejects.toThrow();
			}
			expect(await snapshotFiles()).toEqual(files);
		});
	});

	describe('editing items', () => {
		async function landorfRow(id: number): Promise<{ ref: ItemRef; row: unknown[] }> {
			const inventory = (await readCharacter('ryan-landorf')).character.inventory;
			for (const [location, rows] of Object.entries(inventory)) {
				if (!Array.isArray(rows)) continue;
				const index = rows.findIndex((row) => Array.isArray(row) && row[4] === id);
				if (index !== -1) {
					const row = rows[index] as unknown[];
					return { ref: { slug: 'ryan-landorf', location, index, id, name: String(row[0]) }, row };
				}
			}
			throw new Error(`no row ${id}`);
		}
		/** The form as the editor pre-fills it from a row. */
		function asInput(ref: ItemRef, row: unknown[], overrides: Partial<ItemInput> = {}): ItemInput {
			return {
				slug: ref.slug,
				location: ref.location,
				id: ref.id,
				name: String(row[0]),
				quantity: Number(row[1]),
				category: String(row[2]),
				weight: String(row[3]),
				tags: splitItem(row).tags,
				details: itemEditLines(row).join('\n'),
				...overrides
			};
		}

		it('moves an item to a free ID and carries its DM notes along', async () => {
			const before = await readMetadata();
			const { ref, row } = await landorfRow(209);
			await updateInventoryItem(PARTY, ref, {
				item: asInput(ref, row, { id: 5000 }),
				// 209 is a full entry, not one that leans on a template.
				metadata: before.items[209] as ItemMetadata
			});

			const after = await readMetadata();
			expect(after.items[5000]).toEqual(before.items[209]);
			expect(after.items[209]).toBeUndefined();
			expect(after.nextId).toBe(5001);
			expect((await landorfRow(5000)).row[0]).toBe(ref.name);
		});

		it('refuses to take an ID another row uses', async () => {
			const files = await snapshotFiles();
			const { ref, row } = await landorfRow(209);
			const other = (await landorfRow(212)).ref.name;
			await expect(
				updateInventoryItem(PARTY, ref, { item: asInput(ref, row, { id: 212 }), metadata: meta() })
			).rejects.toThrow(other);
			expect(await snapshotFiles()).toEqual(files);
		});

		it('asks before linking to DM notes that no row points at, then keeps them', async () => {
			// Free up a metadata entry: give its row a new ID but keep a copy of its old notes.
			const metadata = await readMetadata();
			metadata.items[9000] = {
				...emptyItemMetadata(),
				description: 'Lost Ring of Feather Falling'
			};
			await writeFile(join(partyRoot, 'dm', 'item-metadata.yaml'), yaml.dump(metadata));
			const files = await snapshotFiles();

			const { ref, row } = await landorfRow(209);
			const request = {
				item: asInput(ref, row, { id: 9000 }),
				metadata: meta({ description: 'typed in form' })
			};
			await expect(updateInventoryItem(PARTY, ref, request)).rejects.toMatchObject({
				code: 'needs-link',
				message: expect.stringContaining('Lost Ring of Feather Falling')
			});
			expect(await snapshotFiles()).toEqual(files);

			const result = await updateInventoryItem(PARTY, ref, {
				...request,
				linkExistingMetadata: true
			});
			expect(result.linkedExistingMetadata).toBe(true);
			const after = await readMetadata();
			expect(after.items[9000].description).toBe('Lost Ring of Feather Falling');
			// The old notes are left on file rather than deleted.
			expect(after.items[209]).toEqual(metadata.items[209]);
		});

		it('gives an item to another character, keeping its ID', async () => {
			const { ref, row } = await landorfRow(209);
			await updateInventoryItem(PARTY, ref, {
				item: asInput(ref, row, { slug: 'runa-frostwhisper', location: 'pack' }),
				metadata: meta()
			});

			const runaPack = (await readCharacter('runa-frostwhisper')).character.inventory.pack;
			expect(runaPack.some((r: unknown[]) => r[4] === 209)).toBe(true);
			await expect(landorfRow(209)).rejects.toThrow();
			const ids = await allRowIds();
			expect(new Set(ids).size).toBe(ids.length);
		});

		it('refuses to edit a row that changed since the page loaded', async () => {
			const { ref, row } = await landorfRow(209);
			const stale = { ...ref, index: ref.index + 1 };
			await expect(
				updateInventoryItem(PARTY, stale, { item: asInput(ref, row), metadata: meta() })
			).rejects.toMatchObject({ code: 'stale' });
		});

		it('refuses to remove an ID', async () => {
			const { ref, row } = await landorfRow(209);
			await expect(
				updateInventoryItem(PARTY, ref, { item: asInput(ref, row, { id: null }), metadata: meta() })
			).rejects.toThrow('can be changed but not removed');
		});

		it('gives a row without an ID the next free one when saved', async () => {
			const runa = (await readCharacter('runa-frostwhisper')).character.inventory;
			const row = runa.equipped[0];
			const ref: ItemRef = {
				slug: 'runa-frostwhisper',
				location: 'equipped',
				index: 0,
				id: null,
				name: row[0]
			};
			const result = await updateInventoryItem(PARTY, ref, {
				item: asInput(ref, row, { id: null }),
				metadata: meta({ marketValue: 4200 })
			});
			const updated = (await readCharacter('runa-frostwhisper')).character.inventory.equipped[0];
			expect(updated[4]).toBe(result.id);
			// Props and tags beyond the head survive the edit.
			expect(updated.slice(5)).toEqual(row.slice(5));
		});
	});

	describe('decimal IDs (a stack split between characters)', () => {
		async function rowById(slug: string, id: number): Promise<{ ref: ItemRef; row: unknown[] }> {
			const inventory = (await readCharacter(slug)).character.inventory;
			for (const [location, rows] of Object.entries(inventory)) {
				if (!Array.isArray(rows)) continue;
				const index = rows.findIndex((row) => Array.isArray(row) && row[4] === id);
				if (index !== -1) {
					const row = rows[index] as unknown[];
					return { ref: { slug, location, index, id, name: String(row[0]) }, row };
				}
			}
			throw new Error(`no row ${id} for ${slug}`);
		}

		it('shares the notes of the whole ID with no prompt, and leaves them as they were', async () => {
			const before = await readMetadata();
			const result = await addInventoryItem(PARTY, {
				item: item({ slug: 'runa-frostwhisper', id: 209.1 }),
				metadata: meta({ description: 'typed in form' })
			});

			expect(result).toMatchObject({ id: 209.1, linkedExistingMetadata: true });
			expect((await rowById('runa-frostwhisper', 209.1)).row[4]).toBe(209.1);
			const after = await readMetadata();
			expect(after.items[209]).toEqual(before.items[209]);
			expect(Object.keys(after.items)).not.toContain('209.1');
			expect(after.nextId).toBe(before.nextId);
		});

		it('saves an edit to a decimal row into the shared notes', async () => {
			await addInventoryItem(PARTY, {
				item: item({ slug: 'runa-frostwhisper', id: 209.1 }),
				metadata: meta()
			});
			const { ref, row } = await rowById('runa-frostwhisper', 209.1);
			const result = await updateInventoryItem(PARTY, ref, {
				item: {
					...item({ slug: ref.slug, location: ref.location, id: 209.1 }),
					name: String(row[0])
				},
				metadata: meta({ description: 'Shared notes', dmNotes: 'edited from 209.1' })
			});

			expect(result.linkedExistingMetadata).toBe(false);
			expect((await readMetadata()).items[209]).toMatchObject({
				description: 'Shared notes',
				dmNotes: 'edited from 209.1'
			});
		});

		it('refuses a decimal ID another row already uses', async () => {
			await addInventoryItem(PARTY, {
				item: item({ slug: 'runa-frostwhisper', id: 209.1 }),
				metadata: meta()
			});
			await expect(
				addInventoryItem(PARTY, { item: item({ id: 209.1 }), metadata: meta() })
			).rejects.toMatchObject({ status: 409, code: 'duplicate-id' });
		});

		it('leaves shared notes in place when one part of the stack moves to a new ID', async () => {
			const before = await readMetadata();
			await addInventoryItem(PARTY, {
				item: item({ slug: 'runa-frostwhisper', id: 209.1 }),
				metadata: meta()
			});
			const { ref, row } = await rowById('runa-frostwhisper', 209.1);
			await updateInventoryItem(PARTY, ref, {
				item: {
					...item({ slug: ref.slug, location: ref.location, id: 5000 }),
					name: String(row[0])
				},
				metadata: meta({ description: 'Copied notes' })
			});

			const after = await readMetadata();
			expect(after.items[209]).toEqual(before.items[209]);
			expect(after.items[5000]).toMatchObject({ description: 'Copied notes' });
		});

		it('allocates the next whole ID past decimal ones', async () => {
			const before = await readMetadata();
			const high = before.nextId + 10;
			await addInventoryItem(PARTY, { item: item({ id: high + 0.5 }), metadata: meta() });
			const result = await addInventoryItem(PARTY, { item: item(), metadata: meta() });
			expect(result.id).toBe(high + 1);
		});
	});

	it('will not overwrite a DM metadata file it cannot parse', async () => {
		await writeFile(join(partyRoot, 'dm', 'item-metadata.yaml'), 'items: [unclosed');
		const files = await snapshotFiles();
		await expect(addInventoryItem(PARTY, { item: item(), metadata: meta() })).rejects.toThrow(
			'Refusing to overwrite'
		);
		expect(await snapshotFiles()).toEqual(files);
	});

	it('hands out distinct IDs to overlapping requests', async () => {
		const results = await Promise.all(
			[1, 2, 3, 4].map((n) =>
				addInventoryItem(PARTY, { item: item({ name: `Gem ${n}` }), metadata: meta() })
			)
		);
		expect(new Set(results.map((r) => r.id)).size).toBe(4);
	});
	describe('changing several items at once', () => {
		async function refsFor(slug: string, location: string, indexes: number[]): Promise<ItemRef[]> {
			const rows = (await readCharacter(slug)).character.inventory[location];
			return indexes.map((index) => ({
				slug,
				location,
				index,
				id: typeof rows[index][4] === 'number' ? rows[index][4] : null,
				name: String(rows[index][0])
			}));
		}

		it('moves rows to another character, keeping IDs, props and order', async () => {
			const before = (await readCharacter('ryan-landorf')).character.inventory.pack;
			const refs = await refsFor('ryan-landorf', 'pack', [0, 2, 3]);
			const result = await bulkUpdateInventoryItems(PARTY, refs, {
				move: { slug: 'runa-frostwhisper', location: 'cart' }
			});
			expect(result).toEqual({ changed: 3, moved: 3 });

			const pack = (await readCharacter('ryan-landorf')).character.inventory.pack;
			const cart = (await readCharacter('runa-frostwhisper')).character.inventory.cart;
			expect(cart).toEqual([before[0], before[2], before[3]]);
			expect(pack).toEqual(before.filter((_: unknown, i: number) => ![0, 2, 3].includes(i)));
			const ids = await allRowIds();
			expect(new Set(ids).size).toBe(ids.length);
		});

		it('sets the category and adds and removes tags without touching the rest', async () => {
			const before = (await readCharacter('ryan-landorf')).character.inventory.pack;
			const refs = await refsFor('ryan-landorf', 'pack', [0, 1]);
			await bulkUpdateInventoryItems(PARTY, refs, { addTags: ['loot', 'loot'] });
			await bulkUpdateInventoryItems(PARTY, refs, {
				category: 'treasure',
				removeTags: ['loot']
			});
			await bulkUpdateInventoryItems(PARTY, refs, { addTags: ['sold'] });

			const pack = (await readCharacter('ryan-landorf')).character.inventory.pack;
			for (const index of [0, 1]) {
				const parts = splitItem(pack[index]);
				const was = splitItem(before[index]);
				expect(parts.head).toEqual([...was.head.slice(0, 2), 'treasure', ...was.head.slice(3)]);
				expect(parts.tags).toEqual([...was.tags.filter((tag) => tag !== 'sold'), 'sold']);
				expect(parts.props).toEqual(was.props);
				expect(parts.effects).toEqual(was.effects);
			}
			expect(pack.slice(2)).toEqual(before.slice(2));
		});

		it('changes nothing when any selected row has moved since the page loaded', async () => {
			const files = await snapshotFiles();
			const refs = await refsFor('ryan-landorf', 'pack', [0, 1]);
			refs[1] = { ...refs[1], name: 'Something else' };
			await expect(bulkUpdateInventoryItems(PARTY, refs, { addTags: ['loot'] })).rejects.toThrow(
				/no longer where/
			);
			expect(await snapshotFiles()).toEqual(files);
		});

		it('refuses an empty change or an empty selection', async () => {
			const refs = await refsFor('ryan-landorf', 'pack', [0]);
			await expect(bulkUpdateInventoryItems(PARTY, refs, {})).rejects.toThrow('Nothing to change');
			await expect(bulkUpdateInventoryItems(PARTY, [], { addTags: ['x'] })).rejects.toThrow(
				'Select at least one item'
			);
		});
	});

	it('lists every tag used in any party, once each', async () => {
		await addInventoryItem(PARTY, {
			item: item({ tags: ['zz-test-tag', 'magic'] }),
			metadata: meta()
		});
		const tags = await listAllItemTags();
		expect(tags).toContain('zz-test-tag');
		expect(tags).toContain('magic');
		expect(new Set(tags).size).toBe(tags.length);
		expect([...tags].sort((a, b) => a.localeCompare(b))).toEqual(tags);
	});
});
