/**
 * DM inventory editing: add items to a character, edit or move existing ones
 * (between locations or characters), change item IDs, and give IDs to rows
 * that don't have one yet.
 *
 * An item ID (position 4 of an inventory row) is what links the row to its DM
 * metadata, and it must be unique across the whole party. A decimal ID such as
 * 316.1 uses the notes of its whole part (316), so a split stack can sit in
 * several inventories under one set of notes (see notesIdOf). Every change here
 * therefore reads every character in the party plus the metadata, checks the
 * result, and only then writes, all inside the party's write lock.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as yaml from 'js-yaml';
import type { BeefBrainData } from 'bnb-core';
import { editItemFromLines, joinItem, splitItem } from 'bnb-core/items';
import {
	AURA_TYPES,
	extractAuraType,
	getAuraStrength,
	inventoryLocations,
	isItemId,
	nextFreeItemId,
	notesIdOf,
	parsePriceGp,
	resolveItemMetadata
} from '$lib/inventory';
import { listCharacterFiles, listParties, serializeCharacter } from './characters';
import {
	emptyItemMetadata,
	loadDMMetadataForUpdate,
	saveDMMetadata,
	type DMMetadata,
	type ItemMetadata
} from './dmMetadata';
import { partyDir, withPartyLock } from './parties';

/** A request that can't be carried out as asked; nothing has been written. */
export class InventoryEditError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 404 | 409,
		/** `needs-link` means retrying with linkExistingMetadata would succeed. */
		readonly code: 'invalid' | 'not-found' | 'stale' | 'duplicate-id' | 'needs-link' = 'invalid'
	) {
		super(message);
	}
}

/** Where a row was when the page showed it, so a stale page can't edit the wrong row. */
export interface ItemRef {
	slug: string;
	location: string;
	index: number;
	/** The row's ID as shown, or null if it had none. */
	id: number | null;
	name: string;
}

/** The row as the DM wants it to end up. */
export interface ItemInput {
	slug: string;
	location: string;
	/** null: allocate the next free ID. */
	id: number | null;
	name: string;
	quantity: number;
	category: string;
	weight: string;
	tags: string[];
	/** Props and effects as `key: value` lines (see itemEditLines in bnb-core). */
	details: string;
}

export interface SaveItemRequest {
	item: ItemInput;
	metadata: ItemMetadata;
	/**
	 * File the item under this standard item (see ItemTemplate). The template is
	 * created if the key is new, otherwise updated from the shared fields of
	 * `metadata`, so every item using it changes together. The ID's own entry
	 * then keeps only origin and notes. Null or absent keeps the item standalone.
	 */
	templateKey?: string | null;
	/**
	 * When the chosen ID already has DM notes that no row points at, link the
	 * item to those notes (keeping them as they are) instead of refusing.
	 */
	linkExistingMetadata?: boolean;
}

export interface SaveItemResult {
	id: number;
	slug: string;
	location: string;
	/** True when the item now uses DM notes that were already on file for its ID. */
	linkedExistingMetadata: boolean;
}

/**
 * One change applied to several rows at once. Any combination of the fields
 * may be given; at least one must be. IDs (and so the DM notes) never change.
 */
export interface BulkChange {
	/** Move every row to the end of this character's list. */
	move?: { slug: string; location: string } | null;
	/** Set every row's category. */
	category?: string | null;
	/** Add these tags to every row that lacks them. */
	addTags?: string[];
	/** Take these tags off every row that has them. */
	removeTags?: string[];
}

export interface BulkResult {
	/** Rows that actually changed. */
	changed: number;
	/** Of those, rows that moved to another list. */
	moved: number;
}

export interface AssignIdsResult {
	assigned: { slug: string; location: string; name: string; id: number }[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

interface LoadedCharacter {
	slug: string;
	path: string;
	name: string;
	data: Json;
	changed: boolean;
}

interface PartySnapshot {
	party: string;
	characters: LoadedCharacter[];
	metadata: DMMetadata;
}

interface RowHolder {
	character: LoadedCharacter;
	location: string;
	index: number;
	row: unknown[];
}

const LOCATION_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const TEMPLATE_KEY_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const AURA_STRENGTHS = new Set(['none', 'faint', 'moderate', 'strong', 'overwhelming']);

async function loadParty(party: string): Promise<PartySnapshot> {
	const characters: LoadedCharacter[] = [];
	for (const { slug, file } of await listCharacterFiles(party)) {
		const path = join(partyDir(party), file);
		const data = yaml.load(await readFile(path, 'utf-8')) as Json;
		if (!data?.character) continue;
		characters.push({
			slug,
			path,
			name: String(data.character.description?.name ?? slug),
			data,
			changed: false
		});
	}
	return { party, characters, metadata: await loadDMMetadataForUpdate(party) };
}

function inventoryOf(character: LoadedCharacter): Json {
	const inventory = character.data.character.inventory;
	if (inventory && typeof inventory === 'object') return inventory;
	return (character.data.character.inventory = { _on: [] });
}

/** Rows that read as items: the same rule the DM table uses to list them. */
function isItemRow(row: unknown): row is unknown[] {
	return Array.isArray(row) && row.length >= 4 && !!row[0] && !!row[2];
}

function* allRows(snapshot: PartySnapshot): Generator<RowHolder> {
	for (const character of snapshot.characters) {
		const inventory = inventoryOf(character);
		for (const location of inventoryLocations(inventory)) {
			const rows = inventory[location] as unknown[];
			for (let index = 0; index < rows.length; index++) {
				const row = rows[index];
				if (isItemRow(row)) yield { character, location, index, row };
			}
		}
	}
}

function rowId(row: unknown[]): number | null {
	return typeof row[4] === 'number' ? row[4] : null;
}

/** Rows other than `except` whose IDs use the DM notes filed under `notesId`. */
function rowsUsingNotes(
	snapshot: PartySnapshot,
	notesId: number,
	except: unknown[] | undefined
): RowHolder[] {
	const holders: RowHolder[] = [];
	for (const holder of allRows(snapshot)) {
		const id = rowId(holder.row);
		if (holder.row !== except && id !== null && notesIdOf(id) === notesId) holders.push(holder);
	}
	return holders;
}

function describeHolder(holder: RowHolder): string {
	return `${holder.character.name}'s "${String(holder.row[0])}" (${holder.location})`;
}

function nextId(snapshot: PartySnapshot): number {
	const used: number[] = Object.keys(snapshot.metadata.items).map(Number);
	for (const { row } of allRows(snapshot)) {
		const id = rowId(row);
		if (id !== null) used.push(id);
	}
	return nextFreeItemId(Number(snapshot.metadata.nextId), used);
}

function findCharacter(snapshot: PartySnapshot, slug: string): LoadedCharacter {
	const character = snapshot.characters.find((c) => c.slug === slug);
	if (!character) {
		throw new InventoryEditError(`No character "${slug}" in this party`, 404, 'not-found');
	}
	return character;
}

/** The row the page showed, as long as it is still where and what it was. */
function findRow(snapshot: PartySnapshot, ref: ItemRef): RowHolder {
	const character = findCharacter(snapshot, ref.slug);
	const rows = inventoryOf(character)[ref.location];
	const row = Array.isArray(rows) ? rows[ref.index] : undefined;
	if (!isItemRow(row) || String(row[0]) !== ref.name || rowId(row) !== ref.id) {
		throw new InventoryEditError(
			`"${ref.name}" is no longer where this page last saw it (${character.name}, ${ref.location}). ` +
				'The file changed since the page loaded; reload and try again.',
			409,
			'stale'
		);
	}
	return { character, location: ref.location, index: ref.index, row };
}

function cleanText(value: unknown, field: string, { required = false } = {}): string {
	const text = String(value ?? '').trim();
	if (required && !text) throw new InventoryEditError(`${field} is required`, 400);
	return text;
}

function normalizeWeight(value: string): string {
	const text = cleanText(value, 'Weight') || '0 lbs';
	const numeric = Number(text);
	if (Number.isFinite(numeric) && numeric >= 0) return `${text} ${numeric === 1 ? 'lb' : 'lbs'}`;
	if (!/^\d+(\.\d+)?\s*lbs?$/i.test(text)) {
		throw new InventoryEditError(`Weight "${text}" should look like "2 lbs"`, 400);
	}
	return text;
}

function checkId(id: number): number {
	if (!isItemId(id)) {
		throw new InventoryEditError(`Item ID must be a number of 1 or more (got ${id})`, 400);
	}
	return id;
}

function checkMetadata(input: ItemMetadata): ItemMetadata {
	const marketValue = Number(input.marketValue ?? 0);
	if (!Number.isFinite(marketValue) || marketValue < 0) {
		throw new InventoryEditError('Market value must be 0 or more', 400);
	}
	const auraStrength = cleanText(input.auraStrength, 'Aura strength') || 'none';
	if (!AURA_STRENGTHS.has(auraStrength)) {
		throw new InventoryEditError(`Unknown aura strength "${auraStrength}"`, 400);
	}
	const auraType = cleanText(input.auraType, 'Aura type') || 'universal';
	if (!(AURA_TYPES as readonly string[]).includes(auraType)) {
		throw new InventoryEditError(`Unknown aura type "${auraType}"`, 400);
	}
	return {
		description: cleanText(input.description, 'Description'),
		marketValue,
		auraStrength: auraStrength as ItemMetadata['auraStrength'],
		auraType,
		origin: cleanText(input.origin, 'Origin'),
		dmNotes: String(input.dmNotes ?? '').trim()
	};
}

function checkTemplateKey(value: string | null | undefined): string | null {
	const key = cleanText(value, 'Standard item');
	if (!key) return null;
	if (!TEMPLATE_KEY_PATTERN.test(key)) {
		throw new InventoryEditError(
			`Standard item "${key}" should be lower-case words joined by hyphens, like "silver-arrow"`,
			400
		);
	}
	return key;
}

function parseDetailLines(details: string): Record<string, string> {
	const entries: Record<string, string> = {};
	for (const line of String(details ?? '').split('\n')) {
		if (!line.trim()) continue;
		const colon = line.indexOf(':');
		if (colon === -1) {
			throw new InventoryEditError(`Property line "${line.trim()}" needs a "key: value" form`, 400);
		}
		const key = line.slice(0, colon).trim();
		if (key) entries[key] = line.slice(colon + 1).trim();
	}
	return entries;
}

/** Build the row tuple, keeping effects the editor can't show (see editItemFromLines). */
function buildRow(previous: unknown[] | null, input: ItemInput, id: number): unknown[] {
	const quantity = Number(input.quantity);
	if (!Number.isFinite(quantity) || quantity < 0) {
		throw new InventoryEditError('Quantity must be 0 or more', 400);
	}
	const tags = input.tags.map((tag) => cleanText(tag, 'Tag')).filter(Boolean);
	const parts = previous ? splitItem(previous) : { props: {}, effects: [] };
	const base = joinItem({
		head: [
			cleanText(input.name, 'Name', { required: true }),
			quantity,
			cleanText(input.category, 'Category', { required: true }),
			normalizeWeight(input.weight),
			id
		],
		props: parts.props,
		tags,
		effects: parts.effects
	});
	return editItemFromLines(base, parseDetailLines(input.details));
}

function checkLocation(location: string): string {
	const name = cleanText(location, 'Location', { required: true });
	if (!LOCATION_PATTERN.test(name) || name === 'money') {
		throw new InventoryEditError(
			`Location "${name}" should be lower-case words joined by hyphens, like "bag-of-holding"`,
			400
		);
	}
	return name;
}

/** Add a row at the end of one of a character's lists, creating the list if need be. */
function appendRow(target: LoadedCharacter, location: string, row: unknown[]): void {
	const inventory = inventoryOf(target);
	const list = inventory[location];
	if (Array.isArray(list)) {
		// A placeholder `- []` row is how an empty list is written; replace it.
		const placeholder = list.findIndex((entry) => Array.isArray(entry) && entry.length === 0);
		if (placeholder === -1) list.push(row);
		else list.splice(placeholder, 1, row);
	} else if (list === undefined || list === null) {
		inventory[location] = [row];
	} else {
		throw new InventoryEditError(
			`"${location}" in ${target.name}'s inventory isn't an item list`,
			400
		);
	}
	target.changed = true;
}

/** Rewrite the metadata so notes filed under `from` are filed under `to`. */
function renumberMetadata(metadata: DMMetadata, from: number, to: number): void {
	if (from in metadata.items) {
		metadata.items[to] = metadata.items[from];
		delete metadata.items[from];
	}
	for (const [key, value] of Object.entries(metadata.itemMapping)) {
		if (value === from) metadata.itemMapping[key] = to;
	}
}

/**
 * Write every changed character and then the metadata. Every file is rendered
 * (and so validated) before the first write, so a bad edit leaves all of them
 * untouched.
 */
async function commit(snapshot: PartySnapshot): Promise<void> {
	const rendered = snapshot.characters
		.filter((character) => character.changed)
		.map((character) => {
			try {
				return { path: character.path, yaml: serializeCharacter(character.data as BeefBrainData) };
			} catch (error) {
				throw new InventoryEditError(
					`Saving would break ${character.name}'s sheet, so nothing was written: ${
						error instanceof Error ? error.message : error
					}`,
					400
				);
			}
		});
	for (const { path, yaml: content } of rendered) {
		await writeFile(path, content, 'utf-8');
	}
	await saveDMMetadata(snapshot.party, snapshot.metadata);
}

function applySave(
	snapshot: PartySnapshot,
	source: RowHolder | null,
	request: SaveItemRequest
): SaveItemResult {
	const { item } = request;
	const target = findCharacter(snapshot, item.slug);
	const location = checkLocation(item.location);
	const metadata = checkMetadata(request.metadata);
	const templateKey = checkTemplateKey(request.templateKey);
	const previousId = source ? rowId(source.row) : null;

	const previousNotesId = previousId === null ? null : notesIdOf(previousId);
	// Whether other rows still use this row's current notes, so they must stay put.
	const previousNotesShared =
		previousNotesId !== null && rowsUsingNotes(snapshot, previousNotesId, source?.row).length > 0;

	// Settle the ID before touching anything.
	let id: number;
	let linkedExistingMetadata = false;
	if (item.id === null) {
		if (previousId !== null) {
			throw new InventoryEditError(
				`"${String(source!.row[0])}" already has ID ${previousId}; an ID can be changed but not removed`,
				400
			);
		}
		id = nextId(snapshot);
	} else {
		id = checkId(item.id);
		if (id !== previousId) {
			for (const holder of allRows(snapshot)) {
				if (holder.row === source?.row || rowId(holder.row) !== id) continue;
				throw new InventoryEditError(
					`ID ${id} already belongs to ${describeHolder(holder)}. Pick another ID ` +
						`(the next free one is ${nextId(snapshot)}).`,
					409,
					'duplicate-id'
				);
			}
		}
		const notesId = notesIdOf(id);
		const existing = snapshot.metadata.items[notesId];
		if (notesId !== previousNotesId && existing) {
			if (rowsUsingNotes(snapshot, notesId, source?.row).length > 0) {
				// Another row already uses these notes (as 316 or 316.x): share them as they are.
				linkedExistingMetadata = true;
			} else if (!request.linkExistingMetadata) {
				const description = resolveItemMetadata(existing, snapshot.metadata.templates).description;
				const label = description ? `"${description}"` : 'an unnamed item';
				throw new InventoryEditError(
					`ID ${notesId} isn't on any character, but the DM notes already describe it as ${label}. ` +
						'Linking keeps those notes as they are and ignores the notes in this form' +
						(previousNotesId !== null &&
						!previousNotesShared &&
						snapshot.metadata.items[previousNotesId]
							? `; the notes under ID ${previousNotesId} stay on file, unattached.`
							: '.'),
					409,
					'needs-link'
				);
			} else {
				linkedExistingMetadata = true;
			}
		}
	}
	const notesId = notesIdOf(id);

	const row = buildRow(source?.row ?? null, item, id);

	// Place the row: in place when it stays put, otherwise at the end of its new list.
	const stays = source && source.character === target && source.location === location;
	if (stays) {
		(inventoryOf(target)[location] as unknown[])[source.index] = row;
	} else {
		if (source) {
			(inventoryOf(source.character)[source.location] as unknown[]).splice(source.index, 1);
			source.character.changed = true;
		}
		appendRow(target, location, row);
	}
	target.changed = true;

	// Then the metadata.
	if (!linkedExistingMetadata) {
		// Notes this row alone used follow it to its new ID; shared ones stay for the others.
		if (previousNotesId !== null && previousNotesId !== notesId && !previousNotesShared)
			renumberMetadata(snapshot.metadata, previousNotesId, notesId);
		if (templateKey) {
			snapshot.metadata.templates[templateKey] = {
				description: metadata.description || cleanText(item.name, 'Name'),
				marketValue: metadata.marketValue,
				auraStrength: metadata.auraStrength,
				auraType: metadata.auraType
			};
			snapshot.metadata.items[notesId] = {
				template: templateKey,
				origin: metadata.origin,
				dmNotes: metadata.dmNotes
			};
		} else {
			snapshot.metadata.items[notesId] = metadata;
		}
	}
	snapshot.metadata.nextId = Math.max(Number(snapshot.metadata.nextId) || 1, notesId + 1);

	return { id, slug: target.slug, location, linkedExistingMetadata };
}

/** Add a new item to a character. */
export function addInventoryItem(party: string, request: SaveItemRequest): Promise<SaveItemResult> {
	return withPartyLock(party, async () => {
		const snapshot = await loadParty(party);
		const result = applySave(snapshot, null, request);
		await commit(snapshot);
		return result;
	});
}

/** Edit an item in place, move it, give it to another character, or change its ID. */
export function updateInventoryItem(
	party: string,
	ref: ItemRef,
	request: SaveItemRequest
): Promise<SaveItemResult> {
	return withPartyLock(party, async () => {
		const snapshot = await loadParty(party);
		const result = applySave(snapshot, findRow(snapshot, ref), request);
		await commit(snapshot);
		return result;
	});
}

/**
 * Give every row without an ID the next free one. A price string found in the
 * ID slot is not lost: it becomes the item's market value in the DM notes (or,
 * if it can't be read as a price, is quoted in the DM notes).
 */
export function assignMissingItemIds(party: string): Promise<AssignIdsResult> {
	return withPartyLock(party, async () => {
		const snapshot = await loadParty(party);
		let next = nextId(snapshot);
		const assigned: AssignIdsResult['assigned'] = [];

		for (const { character, location, row } of allRows(snapshot)) {
			if (rowId(row) !== null) continue;
			const id = next++;
			const former = row[4];
			const price = parsePriceGp(former);
			const name = String(row[0]);
			const tags = splitItem(row).tags;

			if (row.length === 4) row.push(id);
			else row[4] = id;

			const formerNote =
				price === null && former !== undefined && former !== null && String(former).trim()
					? `Before it had an ID, this row held "${String(former)}" in its ID slot.`
					: '';
			// Start from what the table was already showing for this row, so
			// assigning IDs doesn't visibly change anything but the ID column.
			const magic = tags.includes('magic');
			snapshot.metadata.items[id] = {
				...emptyItemMetadata(),
				description: name,
				marketValue: price ?? 0,
				auraStrength: (magic
					? getAuraStrength(price ?? 0)
					: 'none') as ItemMetadata['auraStrength'],
				auraType: magic ? extractAuraType(name, splitItem(row).props) : 'universal',
				dmNotes: formerNote
			};
			character.changed = true;
			assigned.push({ slug: character.slug, location, name, id });
		}

		if (assigned.length > 0) {
			snapshot.metadata.nextId = Math.max(Number(snapshot.metadata.nextId) || 1, next);
			await commit(snapshot);
		}
		return { assigned };
	});
}

function cleanTags(tags: unknown, field: string): string[] {
	if (tags === undefined || tags === null) return [];
	if (!Array.isArray(tags)) throw new InventoryEditError(`${field} must be a list`, 400);
	return [...new Set(tags.map((tag) => cleanText(tag, field)).filter(Boolean))];
}

/**
 * Apply one change to several rows: move them (to another location or another
 * character), set their category, and add or remove tags. Every row is found
 * as the page showed it before anything changes, so a stale page changes
 * nothing.
 */
export function bulkUpdateInventoryItems(
	party: string,
	refs: ItemRef[],
	change: BulkChange
): Promise<BulkResult> {
	return withPartyLock(party, async () => {
		if (!Array.isArray(refs) || refs.length === 0) {
			throw new InventoryEditError('Select at least one item', 400);
		}
		const category =
			change.category === undefined || change.category === null
				? null
				: cleanText(change.category, 'Category', { required: true });
		const addTags = cleanTags(change.addTags, 'Tag');
		const removeTags = new Set(cleanTags(change.removeTags, 'Tag'));
		if (!change.move && category === null && addTags.length === 0 && removeTags.size === 0) {
			throw new InventoryEditError('Nothing to change', 400);
		}

		const snapshot = await loadParty(party);
		const target = change.move ? findCharacter(snapshot, change.move.slug) : null;
		const location = change.move ? checkLocation(change.move.location) : null;

		const seen = new Set<string>();
		const holders: RowHolder[] = [];
		for (const ref of refs) {
			const key = `${ref.slug}/${ref.location}/${ref.index}`;
			if (seen.has(key)) continue;
			seen.add(key);
			holders.push(findRow(snapshot, ref));
		}

		// Rewrite each row in place first, while every index still holds.
		let changed = 0;
		const moving: { holder: RowHolder; row: unknown[] }[] = [];
		for (const holder of holders) {
			const parts = splitItem(holder.row);
			const head = [...parts.head];
			if (category !== null) head[2] = category;
			const tags = [
				...parts.tags.filter((tag) => !removeTags.has(tag)),
				...addTags.filter((tag) => !parts.tags.includes(tag))
			];
			const row = joinItem({ ...parts, head, tags });
			const edited = JSON.stringify(row) !== JSON.stringify(holder.row);
			if (edited) {
				(inventoryOf(holder.character)[holder.location] as unknown[])[holder.index] = row;
				holder.character.changed = true;
			}
			const moves =
				target !== null && (holder.character !== target || holder.location !== location);
			if (moves) moving.push({ holder, row });
			if (edited || moves) changed++;
		}

		// Then take the movers out, last index first so earlier ones stay put,
		// and add them to the target list in the order they were given.
		const removals = [...moving].sort((a, b) => b.holder.index - a.holder.index);
		for (const { holder } of removals) {
			(inventoryOf(holder.character)[holder.location] as unknown[]).splice(holder.index, 1);
			holder.character.changed = true;
		}
		for (const { row } of moving) appendRow(target!, location!, row);

		if (changed > 0) await commit(snapshot);
		return { changed, moved: moving.length };
	});
}

/** Every tag on any item row in any party, sorted, for suggestions while editing. */
export async function listAllItemTags(): Promise<string[]> {
	const tags = new Set<string>();
	for (const { slug: party } of await listParties()) {
		for (const { file } of await listCharacterFiles(party)) {
			let data: Json;
			try {
				data = yaml.load(await readFile(join(partyDir(party), file), 'utf-8')) as Json;
			} catch {
				continue;
			}
			const inventory = data?.character?.inventory;
			for (const location of inventoryLocations(inventory)) {
				for (const row of inventory[location] as unknown[]) {
					if (isItemRow(row)) for (const tag of splitItem(row).tags) if (tag) tags.add(tag);
				}
			}
		}
	}
	return [...tags].sort((a, b) => a.localeCompare(b));
}
