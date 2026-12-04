/**
 * Inventory management utilities for DM tools
 * Handles parsing, enriching, and exporting inventory data from all characters
 */

import { itemEditLines, splitItem } from 'bnb-core/items';

/** Aura types the DM can assign: magic schools and psionic disciplines. */
export const AURA_TYPES = [
	'none',
	'universal',
	'abjuration',
	'conjuration',
	'divination',
	'enchantment',
	'evocation',
	'illusion',
	'necromancy',
	'transmutation',
	'clairsentience',
	'metacreativity',
	'psychokinesis',
	'psychometabolism',
	'psychoportation',
	'telepathy'
] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CharacterData = Record<string, any>;

/**
 * Represents an inventory item with all relevant fields
 */
export interface InventoryItem {
	itemId: number; // Unique ID tracking the item across transfers; may be decimal (see notesIdOf)
	id: string; // Display identifier (e.g., "001" or "Illigrim/equipped/0")
	key: string; // Row identity on disk: "<slug>/<location>/<index>" (IDs can be missing)
	slug: string; // Character file slug
	index: number; // Position of the row within its location
	pcName: string; // Character name
	location: string; // equipped, pack, horse, etc.
	category: string; // weapon, armor, gear, supplies, potion, scroll, wand, tool, container, magic, etc.
	description: string; // The display name of the item from YAML
	trueDescription: string; // Canonical name/true description from DM metadata
	auraStrength: string; // none, faint, moderate, strong, overwhelming
	auraType: string; // abjuration, conjuration, divination, etc. - magic school
	origin: string; // Where it came from (from DM metadata)
	quantity: number;
	weight: number; // in lbs
	marketValue: number; // in gp (from DM metadata if set, otherwise parsed from YAML)
	tags: string[]; // magic, mw, nonlethal, cold-iron, etc.
	notes: string; // Additional metadata as JSON string
	weightText: string; // Weight exactly as written in the YAML (e.g. "1 lb")
	detailLines: string; // Props and effects as editable `key: value` lines
	dmNotes: string; // DM-only notes from metadata
	templateKey: string; // Standard item this ID is an instance of, or ''
	legacyPrice: string | null; // A price string sitting where the ID belongs, if any
}

/**
 * An ID's DM notes with its standard item (if any) filled in underneath: the
 * template supplies description, value and aura; the entry's own fields win.
 */
export function resolveItemMetadata(
	stored: Record<string, unknown>,
	templates: Record<string, unknown> | undefined
): Record<string, unknown> {
	const { template, ...own } = stored;
	const base = typeof template === 'string' ? templates?.[template] : undefined;
	return { ...(base && typeof base === 'object' ? base : {}), ...own };
}

/** The parts of the DM metadata the table reads. */
export interface DMMetadataView {
	items: Record<number, unknown>;
	itemMapping: Record<string, number>;
	templates?: Record<string, unknown>;
}

/** Inventory keys that are not item lists. */
const NON_ITEM_KEYS = new Set(['money']);

/**
 * Every item list in a character's inventory, in file order. This is every
 * location, not just the carried ones in `_on`: a mount's saddlebags or a bag
 * of holding left at camp are still the party's items.
 */
export function inventoryLocations(inventory: unknown): string[] {
	if (!inventory || typeof inventory !== 'object') return [];
	return Object.entries(inventory as Record<string, unknown>)
		.filter(
			([key, value]) => !key.startsWith('_') && !NON_ITEM_KEYS.has(key) && Array.isArray(value)
		)
		.map(([key]) => key);
}

const COIN_TO_GP: Record<string, number> = { pp: 10, gp: 1, sp: 0.1, cp: 0.01 };

/**
 * Parse a price such as "4200 gp", "2.05 gp" or "5 sp" into gold pieces.
 * Returns null for anything that isn't a single amount in a known coin.
 */
export function parsePriceGp(value: unknown): number | null {
	if (typeof value !== 'string') return null;
	const match = /^\s*(\d+(?:\.\d+)?)\s*(pp|gp|sp|cp)\s*$/i.exec(value);
	if (!match) return null;
	const gp = Number(match[1]) * COIN_TO_GP[match[2].toLowerCase()];
	return Math.round(gp * 100) / 100;
}

/**
 * A row's item ID is a number of 1 or more, unique across the party. A whole
 * ID such as 316 has DM notes of its own. A decimal ID such as 316.1 shares
 * the notes of its whole part (316): one stack of identical items split
 * between characters keeps a single set of notes while every row stays
 * uniquely identified.
 */
export function isItemId(id: unknown): id is number {
	return typeof id === 'number' && Number.isFinite(id) && id >= 1 && id <= Number.MAX_SAFE_INTEGER;
}

/** The DM-notes key for an item ID: its whole part (316.1 → 316). */
export function notesIdOf(id: number): number {
	return Math.trunc(id);
}

/**
 * The next item ID nothing has claimed: past the metadata's own counter, every
 * ID on a character row (decimal ones by their whole part), and every ID the
 * metadata has notes for (including notes no row points at any more, so they
 * are never silently adopted).
 */
export function nextFreeItemId(metadataNextId: number, usedIds: Iterable<number>): number {
	let next = Number.isSafeInteger(metadataNextId) && metadataNextId > 0 ? metadataNextId : 1;
	for (const id of usedIds) {
		if (!isItemId(id)) continue;
		const whole = notesIdOf(id);
		if (whole >= next) next = whole + 1;
	}
	return next;
}

/**
 * Parse individual item from YAML array format
 * Format: [description, quantity, category, weight, itemId, properties?, tags?, effects?]
 */
function parseItem(
	itemArray: unknown[],
	slug: string,
	characterName: string,
	location: string,
	itemIndex: number,
	dmMetadata?: DMMetadataView,
	unmappedIdCounter?: number
): InventoryItem | null {
	if (!Array.isArray(itemArray) || itemArray.length < 4) return null;

	// Format: [description, quantity, category, weight, itemId, properties?, tags?, effects?]
	const [description, quantity, category, weight, itemIdRaw] = itemArray;
	const { props: metadata, tags } = splitItem(itemArray);

	// Skip non-existent items
	if (!description || !category) return null;

	// Item ID is directly in position 4 of the array
	const itemId = typeof itemIdRaw === 'number' ? itemIdRaw : (unmappedIdCounter ?? -1);

	const id = `${String(itemId).padStart(3, '0')}`;
	const qty = typeof quantity === 'number' ? quantity : 1;
	const wt = parseWeight(weight);

	// Get metadata for this item
	let enrichedMetadata = null;
	let templateKey = '';
	const notesId = notesIdOf(itemId);
	if (dmMetadata && itemId >= 1 && dmMetadata.items && notesId in dmMetadata.items) {
		enrichedMetadata = resolveItemMetadata(
			dmMetadata.items[notesId] as Record<string, unknown>,
			dmMetadata.templates
		);
		templateKey = String((dmMetadata.items[notesId] as Record<string, unknown>).template ?? '');
	}

	// Extract metadata values with fallbacks to YAML/auto-detected values
	const trueDescription =
		enrichedMetadata && typeof enrichedMetadata === 'object' && 'description' in enrichedMetadata
			? String((enrichedMetadata as Record<string, unknown>).description) || String(description)
			: String(description);

	// Rows without an ID often still carry their price in the ID slot; show it
	// rather than 0 until the DM records a value in the metadata.
	const legacyPrice = typeof itemIdRaw === 'string' ? itemIdRaw : null;
	const metadataValue =
		enrichedMetadata && typeof enrichedMetadata === 'object' && 'marketValue' in enrichedMetadata
			? Number((enrichedMetadata as Record<string, unknown>).marketValue)
			: (parsePriceGp(legacyPrice) ?? 0);

	const auraStrength =
		enrichedMetadata && typeof enrichedMetadata === 'object' && 'auraStrength' in enrichedMetadata
			? String((enrichedMetadata as Record<string, unknown>).auraStrength)
			: tags && Array.isArray(tags) && tags.includes('magic')
				? getAuraStrength(metadataValue)
				: 'none';

	const auraType =
		enrichedMetadata && typeof enrichedMetadata === 'object' && 'auraType' in enrichedMetadata
			? String((enrichedMetadata as Record<string, unknown>).auraType)
			: extractAuraType(String(description), metadata);

	const origin =
		enrichedMetadata && typeof enrichedMetadata === 'object' && 'origin' in enrichedMetadata
			? String((enrichedMetadata as Record<string, unknown>).origin)
			: '';

	const dmNotes =
		enrichedMetadata && typeof enrichedMetadata === 'object' && 'dmNotes' in enrichedMetadata
			? String((enrichedMetadata as Record<string, unknown>).dmNotes ?? '')
			: '';

	const tagList = Array.isArray(tags) ? (tags as string[]) : [];

	return {
		itemId,
		id,
		key: `${slug}/${location}/${itemIndex}`,
		slug,
		index: itemIndex,
		pcName: characterName,
		location,
		category: String(category),
		description: String(description),
		trueDescription,
		auraStrength,
		auraType,
		origin,
		quantity: qty,
		weight: wt,
		marketValue: metadataValue,
		tags: tagList,
		notes: Object.keys(metadata).length > 0 ? JSON.stringify(metadata) : '',
		weightText: typeof weight === 'number' ? `${weight} lbs` : String(weight ?? ''),
		detailLines: itemEditLines(itemArray).join('\n'),
		dmNotes,
		templateKey,
		legacyPrice
	};
}

/**
 * Parse weight string to number (e.g., "1 lb" -> 1, "0.1 lbs" -> 0.1)
 */
function parseWeight(weight: unknown): number {
	if (typeof weight === 'number') return weight;
	if (typeof weight === 'string') {
		const num = parseFloat(weight);
		return isNaN(num) ? 0 : num;
	}
	return 0;
}

/**
 * Estimate aura strength based on market value
 * D&D 3.5 magic item pricing guidelines
 */
export function getAuraStrength(marketValue: number): string {
	if (marketValue === 0) return 'none';
	if (marketValue < 1000) return 'faint';
	if (marketValue < 5000) return 'moderate';
	if (marketValue < 25000) return 'strong';
	return 'overwhelming';
}

/**
 * Extract aura type (magic school) from item description or metadata
 * This is a heuristic that can be improved with a proper item database
 */
export function extractAuraType(description: string, metadata: unknown): string {
	const desc = description.toLowerCase();

	// Heuristic mappings based on common item keywords
	const schools: Record<string, string[]> = {
		evocation: ['fire', 'ice', 'frost', 'lightning', 'lightning', 'flame', 'staff of fire'],
		divination: ['see', 'detect', 'knowledge', 'detect'],
		transmutation: ['enhance', 'boost', 'increase', 'mighty', 'composite', 'gloves of dex'],
		abjuration: ['resist', 'resistance', 'cloak', 'protection', 'ring of protection'],
		conjuration: ['bag', 'portable', 'container'],
		enchantment: ['charm', 'compulsion', 'wish', 'ring of'],
		necromancy: ['death', 'curse']
	};

	for (const [school, keywords] of Object.entries(schools)) {
		if (keywords.some((kw) => desc.includes(kw))) {
			return school;
		}
	}

	// If metadata has school info, use it
	if (metadata && typeof metadata === 'object' && 'school' in metadata) {
		return String(metadata.school);
	}

	return 'universal'; // Generic aura type for items that don't match
}

/**
 * Extract all inventory items from all characters
 */
export function extractAllInventoryItems(
	characters: { slug: string; character: CharacterData }[],
	dmMetadata?: DMMetadataView
): InventoryItem[] {
	const items: InventoryItem[] = [];
	let unmappedIdCounter = -1; // Counter for items without mappings

	for (const { slug, character } of characters) {
		const charName = character.description?.name ?? slug;
		const inventory = character.inventory;

		if (!inventory || typeof inventory !== 'object') continue;

		for (const location of inventoryLocations(inventory)) {
			const locationItems = inventory[location];
			if (!Array.isArray(locationItems)) continue;

			// Parse each item at this location
			for (let i = 0; i < locationItems.length; i++) {
				const item = parseItem(
					locationItems[i] as unknown[],
					slug,
					charName,
					location,
					i,
					dmMetadata,
					unmappedIdCounter
				);
				if (item) {
					// If this was an unmapped item, decrement counter for next unmapped item
					if (item.itemId < 0 && item.itemId === unmappedIdCounter) {
						unmappedIdCounter--;
					}
					items.push(item);
				}
			}
		}
	}

	return items;
}

/**
 * Items whose YAML row has no numeric ID in position 4. They are given negative
 * placeholder IDs so the table can key them, but nothing can be linked to them
 * in the party's DM metadata until they are assigned real IDs.
 */
export interface MissingItemIds {
	count: number;
	byCharacter: { pcName: string; count: number }[];
}

export function getMissingItemIds(items: InventoryItem[]): MissingItemIds | undefined {
	const counts = new Map<string, number>();
	for (const item of items) {
		if (item.itemId > 0) continue;
		counts.set(item.pcName, (counts.get(item.pcName) ?? 0) + 1);
	}

	if (counts.size === 0) return undefined;

	return {
		count: [...counts.values()].reduce((sum, count) => sum + count, 0),
		byCharacter: [...counts]
			.map(([pcName, count]) => ({ pcName, count }))
			.sort((a, b) => b.count - a.count || a.pcName.localeCompare(b.pcName))
	};
}

export function formatMissingItemIdWarning(missing: MissingItemIds): string {
	const owners = missing.byCharacter.map(({ pcName, count }) => `${pcName} (${count})`).join(', ');
	const items = missing.count === 1 ? '1 item has' : `${missing.count} items have`;
	return `${items} no unique ID, so DM metadata cannot be attached: ${owners}.`;
}

/**
 * Sort and filter inventory items
 */
export function sortInventoryItems(
	items: InventoryItem[],
	sortBy: 'pc' | 'location' | 'category' | 'value' = 'pc'
): InventoryItem[] {
	const sorted = [...items];

	switch (sortBy) {
		case 'pc':
			sorted.sort(
				(a, b) => a.pcName.localeCompare(b.pcName) || a.location.localeCompare(b.location)
			);
			break;
		case 'location':
			sorted.sort(
				(a, b) => a.location.localeCompare(b.location) || a.pcName.localeCompare(b.pcName)
			);
			break;
		case 'category':
			sorted.sort(
				(a, b) => a.category.localeCompare(b.category) || a.pcName.localeCompare(b.pcName)
			);
			break;
		case 'value':
			sorted.sort(
				(a, b) =>
					b.marketValue * b.quantity - a.marketValue * a.quantity ||
					a.pcName.localeCompare(b.pcName)
			);
			break;
	}

	return sorted;
}

/**
 * Get summary statistics
 */
export function getInventorySummary(items: InventoryItem[]) {
	const totalValue = items.reduce((sum, item) => sum + item.marketValue * item.quantity, 0);
	const totalWeight = items.reduce((sum, item) => sum + item.weight * item.quantity, 0);
	const magicItemCount = items.filter((item) => item.tags.includes('magic')).length;
	const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);

	return {
		totalItems,
		totalValue,
		totalWeight,
		magicItemCount,
		byCategory: groupBy(items, (item) => item.category),
		byPC: groupBy(items, (item) => item.pcName)
	};
}

/**
 * Group items by a key function
 */
function groupBy<T>(items: T[], keyFn: (item: T) => string): Record<string, T[]> {
	const groups: Record<string, T[]> = {};
	for (const item of items) {
		const key = keyFn(item);
		if (!groups[key]) groups[key] = [];
		groups[key].push(item);
	}
	return groups;
}
