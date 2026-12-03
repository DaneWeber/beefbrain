import { json } from '@sveltejs/kit';
import {
	addInventoryItem,
	assignMissingItemIds,
	bulkUpdateInventoryItems,
	InventoryEditError,
	updateInventoryItem,
	type BulkChange,
	type ItemRef,
	type SaveItemRequest
} from '$lib/server/dmInventory';

/**
 * DM inventory changes. Body: `{ action, ... }` as JSON.
 * - `add`: `{ item, metadata, templateKey?, linkExistingMetadata? }`
 * - `update`: `{ ref, item, metadata, templateKey?, linkExistingMetadata? }`
 * - `bulkUpdate`: `{ refs, change }` (see BulkChange)
 * - `assignMissingIds`: no other fields
 */
export async function POST({ request, params }) {
	if (process.env.BNB_READ_ONLY === 'true') {
		return json({ error: 'This deployment is read-only' }, { status: 403 });
	}

	let body: {
		action?: string;
		ref?: ItemRef;
		refs?: ItemRef[];
		change?: BulkChange;
	} & Partial<SaveItemRequest>;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Request body must be JSON' }, { status: 400 });
	}

	try {
		switch (body.action) {
			case 'add':
				return json(await addInventoryItem(params.party, toSaveRequest(body)));
			case 'update':
				if (!body.ref) return json({ error: 'Which item to update is missing' }, { status: 400 });
				return json(await updateInventoryItem(params.party, body.ref, toSaveRequest(body)));
			case 'bulkUpdate':
				if (!body.change || typeof body.change !== 'object') {
					return json({ error: 'What to change is missing' }, { status: 400 });
				}
				return json(await bulkUpdateInventoryItems(params.party, body.refs ?? [], body.change));
			case 'assignMissingIds':
				return json(await assignMissingItemIds(params.party));
			default:
				return json({ error: 'Unknown inventory action' }, { status: 400 });
		}
	} catch (error) {
		if (error instanceof InventoryEditError) {
			return json({ error: error.message, code: error.code }, { status: error.status });
		}
		console.error(`DM inventory update failed for ${params.party}:`, error);
		return json(
			{ error: `Inventory update failed: ${error instanceof Error ? error.message : error}` },
			{ status: 500 }
		);
	}
}

function toSaveRequest(body: Partial<SaveItemRequest>): SaveItemRequest {
	if (!body.item || !body.metadata) {
		throw new InventoryEditError('Item and metadata fields are required', 400);
	}
	return {
		item: { ...body.item, tags: Array.isArray(body.item.tags) ? body.item.tags : [] },
		metadata: body.metadata,
		templateKey: typeof body.templateKey === 'string' ? body.templateKey : null,
		linkExistingMetadata: body.linkExistingMetadata === true
	};
}
