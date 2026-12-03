/**
 * DM-only metadata management for inventory items
 * Tracks unique item IDs, descriptions, values, auras, and notes
 *
 * Metadata is scoped per party: item IDs live in each character's YAML and are
 * only unique within a party, so two parties would otherwise read each other's
 * notes for any ID they happen to share.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import * as yaml from 'js-yaml';
import { partyDir } from './parties';
import { resolveItemMetadata } from '$lib/inventory';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type YAMLData = Record<string, any>;

/** DM metadata sits beside the party's character files, in its own subdirectory. */
export function dmMetadataPath(party: string): string {
	return join(partyDir(party), 'dm', 'item-metadata.yaml');
}

/**
 * Item metadata stored per unique ID
 */
export interface ItemMetadata {
	description: string; // Canonical/true description
	marketValue: number; // In gold pieces
	auraStrength: 'none' | 'faint' | 'moderate' | 'strong' | 'overwhelming';
	auraType: string; // Magic school or 'universal'
	origin: string; // Where/how it was acquired
	dmNotes: string; // DM-only notes
}

/**
 * A standard item defined once (silver arrows, a belt of giant strength +2) and
 * shared by every item ID that names it. Only the fields an instance does not
 * own live here: `origin` and `dmNotes` always belong to the individual item.
 */
export type ItemTemplate = Pick<
	ItemMetadata,
	'description' | 'marketValue' | 'auraStrength' | 'auraType'
>;

/** An ID's entry: everything, or just origin/notes plus the template that supplies the rest. */
export type StoredItemMetadata = Partial<ItemMetadata> & { template?: string };

/**
 * Complete DM metadata structure
 */
export interface DMMetadata {
	nextId: number;
	/** The reference list of standard items, by key such as `silver-arrow`. */
	templates: Record<string, ItemTemplate>;
	items: Record<number, StoredItemMetadata>;
	itemMapping: Record<string, number>; // "pcName/location/index" -> itemId
}

/** Metadata for a party with nothing recorded yet. */
function emptyMetadata(): DMMetadata {
	return { nextId: 1, templates: {}, items: {}, itemMapping: {} };
}

/** Notes for an item the DM hasn't described yet. */
export function emptyItemMetadata(): ItemMetadata {
	return {
		description: '',
		marketValue: 0,
		auraStrength: 'none',
		auraType: 'universal',
		origin: '',
		dmNotes: ''
	};
}

function parseMetadata(raw: string): DMMetadata {
	const data = (yaml.load(raw) ?? {}) as YAMLData;
	if (typeof data !== 'object' || Array.isArray(data)) {
		throw new Error('DM metadata is not a YAML mapping');
	}
	return {
		nextId: data.nextId ?? 1,
		templates: data.templates ?? {},
		items: data.items ?? {},
		itemMapping: data.itemMapping ?? {}
	};
}

/**
 * Load one party's DM metadata, or empty metadata when the party has none.
 */
export async function loadDMMetadata(party: string): Promise<DMMetadata> {
	// Resolved outside the try so an invalid party slug raises instead of being
	// reported as "this party has no metadata".
	const filePath = dmMetadataPath(party);
	try {
		return parseMetadata(await readFile(filePath, 'utf-8'));
	} catch {
		// Return empty metadata if the party has no file (or an unreadable one)
		return emptyMetadata();
	}
}

/**
 * Load DM metadata in order to change it. Only a missing file counts as empty:
 * a file that exists but can't be read or parsed raises, because saving over it
 * would throw away every note it holds.
 */
export async function loadDMMetadataForUpdate(party: string): Promise<DMMetadata> {
	const filePath = dmMetadataPath(party);
	let raw: string;
	try {
		raw = await readFile(filePath, 'utf-8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyMetadata();
		throw error;
	}
	try {
		return parseMetadata(raw);
	} catch (error) {
		throw new Error(`Refusing to overwrite unreadable DM metadata at ${filePath}: ${error}`, {
			cause: error
		});
	}
}

/**
 * Save one party's DM metadata, creating its directory on first write.
 */
export async function saveDMMetadata(party: string, metadata: DMMetadata): Promise<void> {
	const filePath = dmMetadataPath(party);
	// lineWidth -1 keeps long descriptions on one line, matching the file as
	// written by hand, so a save only changes the entries that were edited.
	const yamlContent = yaml.dump(
		{
			nextId: metadata.nextId,
			// Left out while empty so parties not using templates keep their file as is.
			...(Object.keys(metadata.templates).length > 0 ? { templates: metadata.templates } : {}),
			items: metadata.items,
			itemMapping: metadata.itemMapping
		},
		{ lineWidth: -1 }
	);
	await mkdir(dirname(filePath), { recursive: true });
	await writeFile(filePath, yamlContent, 'utf-8');
}

/**
 * Get or create item ID for a specific item instance
 * @param pcName Character name
 * @param location Inventory location (equipped, pack, horse, etc)
 * @param itemIndex Index of item in location array
 * @param metadata Current metadata (will be updated if needed)
 * @returns { itemId, isNew }
 */
export function getOrCreateItemId(
	pcName: string,
	location: string,
	itemIndex: number,
	metadata: DMMetadata
): { itemId: number; isNew: boolean } {
	const key = `${pcName}/${location}/${itemIndex}`;

	if (key in metadata.itemMapping) {
		return { itemId: metadata.itemMapping[key], isNew: false };
	}

	// Create new ID
	const itemId = metadata.nextId;
	metadata.nextId += 1;
	metadata.itemMapping[key] = itemId;

	// Initialize item metadata with defaults
	if (!(itemId in metadata.items)) {
		metadata.items[itemId] = {
			description: '',
			marketValue: 0,
			auraStrength: 'none',
			auraType: 'universal',
			origin: '',
			dmNotes: ''
		};
	}

	return { itemId, isNew: true };
}

/**
 * Get metadata for an item ID
 */
export function getItemMetadata(itemId: number, metadata: DMMetadata): ItemMetadata | null {
	const stored = metadata.items[itemId];
	if (!stored) return null;
	// An entry may leave fields to its template, or omit them altogether.
	return {
		...emptyItemMetadata(),
		...resolveItemMetadata(stored, metadata.templates)
	} as ItemMetadata;
}

/**
 * Update metadata for an item ID
 */
export function updateItemMetadata(
	itemId: number,
	updates: Partial<ItemMetadata>,
	metadata: DMMetadata
): void {
	if (!(itemId in metadata.items)) {
		metadata.items[itemId] = {
			description: '',
			marketValue: 0,
			auraStrength: 'none',
			auraType: 'universal',
			origin: '',
			dmNotes: ''
		};
	}
	metadata.items[itemId] = { ...metadata.items[itemId], ...updates };
}

/**
 * Find item ID by location key
 */
export function findItemIdByLocation(key: string, metadata: DMMetadata): number | null {
	return metadata.itemMapping[key] ?? null;
}

/**
 * Get all item IDs
 */
export function getAllItemIds(metadata: DMMetadata): number[] {
	return Object.values(metadata.itemMapping)
		.filter((id, idx, arr) => arr.indexOf(id) === idx)
		.sort((a, b) => a - b);
}
