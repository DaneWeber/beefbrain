<script lang="ts">
	import { tick } from 'svelte';
	import { base } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { downloadInventoryCSV } from '$lib/csvExport';
	import {
		formatMissingItemIdWarning,
		getMissingItemIds,
		nextFreeItemId,
		type InventoryItem
	} from '$lib/inventory';
	import InventoryItemEditor, {
		type EditorCharacter,
		type EditorTemplate,
		type IdContext
	} from './InventoryItemEditor.svelte';

	interface Props {
		items: InventoryItem[];
		summary?: {
			totalItems: number;
			totalValue: number;
			totalWeight: number;
			magicItemCount: number;
			byCategory: Record<string, InventoryItem[]>;
			byPC: Record<string, InventoryItem[]>;
		};
		/** Editing needs all of these; without `editing` the table is read-only. */
		editing?: {
			party: string;
			characters: EditorCharacter[];
			/** The party's standard items, without usage counts (those come from the rows). */
			templates: Omit<EditorTemplate, 'usedBy'>[];
			/** DM metadata: its own ID counter and the notes it holds, by ID. */
			metadataNextId: number;
			metadataDescriptions: Record<number, string>;
		};
	}

	let { items, summary, editing }: Props = $props();

	/** null: closed; 'new': adding; otherwise the key of the row being edited. */
	let editorTarget: string | null = $state(null);
	let statusMessage: string | null = $state(null);
	let actionError: string | null = $state(null);
	let assigning = $state(false);
	let editorElement: HTMLElement | undefined = $state();

	const editingItem = $derived(
		editorTarget && editorTarget !== 'new'
			? (items.find((item) => item.key === editorTarget) ?? null)
			: null
	);

	const idContext: IdContext = $derived.by(() => {
		const rowIds = new Map<number, { key: string; label: string }>();
		for (const item of items) {
			if (item.itemId > 0) {
				rowIds.set(item.itemId, {
					key: item.key,
					label: `${item.pcName}'s "${item.description}" (${item.location})`
				});
			}
		}
		const metadataDescriptions = editing?.metadataDescriptions ?? {};
		return {
			rowIds,
			metadataDescriptions,
			nextId: nextFreeItemId(editing?.metadataNextId ?? 1, [
				...rowIds.keys(),
				...Object.keys(metadataDescriptions).map(Number)
			])
		};
	});

	const editorTemplates: EditorTemplate[] = $derived(
		(editing?.templates ?? []).map((template) => ({
			...template,
			usedBy: items.filter((item) => item.templateKey === template.key).length
		}))
	);

	async function openEditor(target: string) {
		if (editorTarget === target) return;
		editorTarget = target;
		statusMessage = null;
		actionError = null;
		await tick();
		// The editor opens under the clicked row, so usually this only nudges it into view.
		editorElement?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
	}

	/** Row clicks edit, but not when the click was on a control or a text selection. */
	function rowClicked(event: MouseEvent, key: string) {
		if (!editing) return;
		if ((event.target as HTMLElement).closest('button, a, input, select, textarea')) return;
		if (window.getSelection()?.toString()) return;
		openEditor(key);
	}

	function rowKeydown(event: KeyboardEvent, key: string) {
		if (!editing || event.target !== event.currentTarget) return;
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			openEditor(key);
		}
	}

	function closeEditor(message?: string) {
		editorTarget = null;
		if (message) statusMessage = message;
	}

	async function assignMissingIds() {
		if (!editing || !missingItemIds) return;
		const count = missingItemIds.count;
		const ok = confirm(
			`Give ${count} item${count === 1 ? '' : 's'} new IDs, starting at ${idContext.nextId}?\n\n` +
				'Each gets a DM-notes entry. A price written where the ID belongs (like "2 gp") becomes ' +
				"that entry's market value. Only the rows without an ID change."
		);
		if (!ok) return;
		assigning = true;
		actionError = null;
		statusMessage = null;
		try {
			const response = await fetch(`${base}/parties/${editing.party}/dm/inventory`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'assignMissingIds' })
			});
			const body = await response.json();
			if (!response.ok) {
				actionError = body.error ?? 'Assigning IDs failed';
				return;
			}
			const assigned = body.assigned as { id: number }[];
			await invalidateAll();
			statusMessage =
				assigned.length === 0
					? 'Every item already has an ID.'
					: `Assigned IDs ${assigned[0].id}–${assigned[assigned.length - 1].id} to ${assigned.length} items.`;
		} catch (caught) {
			actionError = caught instanceof Error ? caught.message : String(caught);
		} finally {
			assigning = false;
		}
	}

	type SortField =
		| 'itemId'
		| 'pcName'
		| 'location'
		| 'category'
		| 'description'
		| 'quantity'
		| 'weight'
		| 'marketValue';
	type SortOrder = 'asc' | 'desc';

	let sortField: SortField = $state('itemId');
	let sortOrder: SortOrder = $state('asc');
	let filterCategory = $state('');
	let filterPC = $state('');
	let filterLocation = $state('');
	let searchText = $state('');

	const missingItemIds = $derived(getMissingItemIds(items));

	// Get unique values for filters
	const categories = $derived(Array.from(new Set(items.map((i) => i.category))).sort());
	const pcs = $derived(Array.from(new Set(items.map((i) => i.pcName))).sort());
	const locations = $derived(Array.from(new Set(items.map((i) => i.location))).sort());

	// Filter items based on criteria
	const filteredItems = $derived(
		items.filter((item) => {
			if (filterCategory && item.category !== filterCategory) return false;
			if (filterPC && item.pcName !== filterPC) return false;
			if (filterLocation && item.location !== filterLocation) return false;
			if (searchText) {
				const search = searchText.toLowerCase();
				return (
					item.description.toLowerCase().includes(search) ||
					item.category.toLowerCase().includes(search) ||
					item.pcName.toLowerCase().includes(search) ||
					item.id.toLowerCase().includes(search)
				);
			}
			return true;
		})
	);

	// Sort items
	const sortedItems = $derived.by(() => {
		const sorted = [...filteredItems];
		sorted.sort((a, b) => {
			let aVal: string | number = '';
			let bVal: string | number = '';

			switch (sortField) {
				case 'itemId':
					aVal = a.itemId;
					bVal = b.itemId;
					break;
				case 'pcName':
					aVal = a.pcName;
					bVal = b.pcName;
					break;
				case 'location':
					aVal = a.location;
					bVal = b.location;
					break;
				case 'category':
					aVal = a.category;
					bVal = b.category;
					break;
				case 'description':
					aVal = a.description;
					bVal = b.description;
					break;
				case 'quantity':
					aVal = a.quantity;
					bVal = b.quantity;
					break;
				case 'weight':
					aVal = a.weight;
					bVal = b.weight;
					break;
				case 'marketValue':
					aVal = a.marketValue;
					bVal = b.marketValue;
					break;
			}

			if (typeof aVal === 'string' && typeof bVal === 'string') {
				return sortOrder === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
			}
			return sortOrder === 'asc' ? (aVal > bVal ? 1 : -1) : aVal < bVal ? 1 : -1;
		});
		return sorted;
	});

	// Calculate filtered totals
	const filteredStats = $derived.by(() => {
		let totalValue = 0;
		let totalWeight = 0;
		let totalQty = 0;
		let magicCount = 0;

		for (const item of filteredItems) {
			totalValue += item.marketValue * item.quantity;
			totalWeight += item.weight * item.quantity;
			totalQty += item.quantity;
			if (item.tags.includes('magic')) magicCount++;
		}

		return { totalValue, totalWeight, totalQty, magicCount };
	});

	function handleSort(field: SortField) {
		if (sortField === field) {
			sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
		} else {
			sortField = field;
			sortOrder = 'asc';
		}
	}

	function handleCSVExport() {
		downloadInventoryCSV(sortedItems, `inventory-${new Date().toISOString().split('T')[0]}.csv`);
	}

	function getSortIndicator(field: SortField): string {
		if (sortField !== field) return '';
		return sortOrder === 'asc' ? ' ▲' : ' ▼';
	}
</script>

<div class="inventory-grid">
	{#if missingItemIds}
		<div class="missing-id-warning" role="status">
			<span>
				<strong>Missing item IDs:</strong>
				{formatMissingItemIdWarning(missingItemIds)}
			</span>
			{#if editing}
				<button class="assign-btn no-print" onclick={assignMissingIds} disabled={assigning}>
					{assigning ? 'Assigning…' : `Assign IDs to ${missingItemIds.count}`}
				</button>
			{/if}
		</div>
	{/if}

	{#if statusMessage}
		<p class="save-status" role="status">{statusMessage}</p>
	{/if}
	{#if actionError}
		<p class="action-error" role="alert">{actionError}</p>
	{/if}

	{#snippet editor()}
		{#if editing}
			<div bind:this={editorElement}>
				{#key editorTarget}
					<InventoryItemEditor
						party={editing.party}
						characters={editing.characters}
						{categories}
						{idContext}
						templates={editorTemplates}
						item={editingItem}
						onDone={(message) => closeEditor(message)}
						onCancel={() => closeEditor()}
					/>
				{/key}
			</div>
		{/if}
	{/snippet}

	{#if editing && editorTarget === 'new'}
		{@render editor()}
	{/if}

	<div class="summary-panel">
		<h3>Inventory Summary</h3>
		{#if summary}
			<div class="summary-stats">
				<div class="stat">
					<span class="label">Total Items</span>
					<span class="value">{summary.totalItems}</span>
				</div>
				<div class="stat">
					<span class="label">Total Value</span>
					<span class="value">{summary.totalValue.toLocaleString()} gp</span>
				</div>
				<div class="stat">
					<span class="label">Total Weight</span>
					<span class="value">{summary.totalWeight.toFixed(1)} lbs</span>
				</div>
				<div class="stat">
					<span class="label">Magic Items</span>
					<span class="value">{summary.magicItemCount}</span>
				</div>
			</div>
		{:else if filteredItems.length > 0}
			<div class="summary-stats">
				<div class="stat">
					<span class="label">Filtered Items</span>
					<span class="value">{filteredItems.length}</span>
				</div>
				<div class="stat">
					<span class="label">Total Value</span>
					<span class="value">{filteredStats.totalValue.toLocaleString()} gp</span>
				</div>
				<div class="stat">
					<span class="label">Total Weight</span>
					<span class="value">{filteredStats.totalWeight.toFixed(1)} lbs</span>
				</div>
				<div class="stat">
					<span class="label">Magic Items</span>
					<span class="value">{filteredStats.magicCount}</span>
				</div>
			</div>
		{/if}
	</div>

	<div class="controls">
		<div class="search-bar">
			<input
				type="text"
				placeholder="Search items, categories, PCs..."
				bind:value={searchText}
				class="search-input"
			/>
		</div>

		<div class="filter-group">
			<select bind:value={filterPC} class="filter-select">
				<option value="">All Characters</option>
				{#each pcs as pc}
					<option value={pc}>{pc}</option>
				{/each}
			</select>

			<select bind:value={filterLocation} class="filter-select">
				<option value="">All Locations</option>
				{#each locations as loc}
					<option value={loc}>{loc}</option>
				{/each}
			</select>

			<select bind:value={filterCategory} class="filter-select">
				<option value="">All Categories</option>
				{#each categories as cat}
					<option value={cat}>{cat}</option>
				{/each}
			</select>

			<button onclick={handleCSVExport} class="export-btn">📥 Export CSV</button>
			{#if editing}
				<button onclick={() => openEditor('new')} class="add-btn no-print">+ Add item</button>
			{/if}
		</div>
	</div>

	<div class="table-container">
		<table class="inventory-table">
			<thead>
				<tr>
					<th onclick={() => handleSort('itemId')}>Item ID {getSortIndicator('itemId')}</th>
					<th onclick={() => handleSort('pcName')}>PC {getSortIndicator('pcName')}</th>
					<th onclick={() => handleSort('location')}>Location {getSortIndicator('location')}</th>
					<th onclick={() => handleSort('category')}>Category {getSortIndicator('category')}</th>
					<th onclick={() => handleSort('description')}
						>Description {getSortIndicator('description')}</th
					>
					<th>True Description</th>
					<th>Aura Strength</th>
					<th>Aura Type</th>
					<th>Origin</th>
					<th onclick={() => handleSort('quantity')} class="numeric"
						>Qty {getSortIndicator('quantity')}</th
					>
					<th onclick={() => handleSort('weight')} class="numeric"
						>Weight {getSortIndicator('weight')}</th
					>
					<th onclick={() => handleSort('marketValue')} class="numeric">
						Value {getSortIndicator('marketValue')}
					</th>
					<th class="numeric">Total Value</th>
					<th>Tags</th>
					{#if editing}<th class="no-print"><span class="visually-hidden">Actions</span></th>{/if}
				</tr>
			</thead>
			<tbody>
				{#each sortedItems as item (item.key)}
					<tr
						class:magic={item.tags.includes('magic')}
						class:editing={item.key === editorTarget}
						class:clickable={!!editing}
						onclick={(event) => rowClicked(event, item.key)}
						onkeydown={(event) => rowKeydown(event, item.key)}
						tabindex={editing ? 0 : undefined}
						aria-label={editing ? `Edit ${item.description} (${item.pcName})` : undefined}
					>
						<td class="id-cell">
							{#if item.itemId > 0}
								{item.itemId}
							{:else}
								<span class="no-id" title="No unique ID assigned">&mdash;</span>
							{/if}
						</td>
						<td class="pc-cell">{item.pcName}</td>
						<td class="location-cell">{item.location}</td>
						<td class="category-cell">{item.category}</td>
						<td class="description-cell">{item.description}</td>
						<td class="description-cell">{item.trueDescription}</td>
						<td class="aura-strength-cell">{item.auraStrength}</td>
						<td class="aura-type-cell">{item.auraType}</td>
						<td class="origin-cell">{item.origin || '-'}</td>
						<td class="numeric">{item.quantity}</td>
						<td class="numeric">{item.weight}</td>
						<td class="numeric">{item.marketValue}</td>
						<td class="numeric">{(item.marketValue * item.quantity).toLocaleString()}</td>
						<td class="tags-cell">
							{#if item.tags.length > 0}
								<span class="tag-list">{item.tags.join(', ')}</span>
							{/if}
						</td>
						{#if editing}
							<td class="no-print">
								<button
									class="row-edit-btn"
									onclick={() => openEditor(item.key)}
									aria-label={`Edit ${item.description} (${item.pcName})`}>Edit</button
								>
							</td>
						{/if}
					</tr>
					{#if editing && item.key === editorTarget}
						<tr class="editor-row no-print">
							<td colspan="15">{@render editor()}</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>

	{#if sortedItems.length === 0}
		<div class="empty-state">
			<p>No items match the current filters.</p>
		</div>
	{/if}
</div>

<style>
	.missing-id-warning {
		background: #fff4e5;
		border: 1px solid #f0b37e;
		border-radius: 4px;
		padding: 0.6rem 0.8rem;
		color: #7a4b12;
	}
	.missing-id-warning {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}
	.no-id {
		color: #999;
	}
	.assign-btn,
	.add-btn {
		padding: 0.5rem 0.9rem;
		border-radius: 3px;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.assign-btn {
		background: #7a4b12;
		color: white;
		border: none;
	}
	.add-btn {
		background: white;
		color: #1a5490;
		border: 1px solid #1a5490;
	}
	.assign-btn:disabled {
		opacity: 0.6;
		cursor: wait;
	}
	.save-status,
	.action-error {
		margin: 0;
		padding: 0.5rem 0.8rem;
		border-radius: 4px;
	}
	.save-status {
		background: #e8f5e9;
		border: 1px solid #a5d6a7;
		color: #1b5e20;
	}
	.action-error {
		background: #fdecea;
		border: 1px solid #f5c2c0;
		color: #c62828;
	}
	.inventory-table tbody tr.clickable {
		cursor: pointer;
	}
	.inventory-table tbody tr.editor-row,
	.inventory-table tbody tr.editor-row:hover {
		background: #f5f9fd;
		cursor: default;
	}
	.inventory-table tbody tr.editor-row > td {
		padding: 0.75rem;
	}
	.row-edit-btn {
		padding: 0.15rem 0.5rem;
		font-size: 0.78rem;
		border: 1px solid #bbb;
		background: white;
		border-radius: 3px;
		cursor: pointer;
	}
	.row-edit-btn:hover {
		border-color: #1a5490;
		color: #1a5490;
	}
	.inventory-table tbody tr.editing {
		outline: 2px solid #1a5490;
		outline-offset: -2px;
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	.inventory-grid {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		padding: 1rem;
		background: #f5f5f5;
		border-radius: 4px;
	}

	.summary-panel {
		background: white;
		padding: 1rem;
		border-radius: 4px;
		border: 1px solid #ddd;
	}

	.summary-panel h3 {
		margin: 0 0 1rem 0;
		font-size: 0.95rem;
		color: #333;
	}

	.summary-stats {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
		gap: 1rem;
	}

	.stat {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}

	.stat .label {
		font-size: 0.75rem;
		color: #666;
		font-weight: 600;
		text-transform: uppercase;
	}

	.stat .value {
		font-size: 1.1rem;
		font-weight: bold;
		color: #1a5490;
	}

	.controls {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		background: white;
		padding: 1rem;
		border-radius: 4px;
		border: 1px solid #ddd;
	}

	.search-bar {
		display: flex;
		gap: 0.5rem;
	}

	.search-input {
		flex: 1;
		padding: 0.6rem;
		border: 1px solid #ddd;
		border-radius: 3px;
		font-size: 0.9rem;
	}

	.filter-group {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.filter-select {
		padding: 0.6rem 0.75rem;
		border: 1px solid #ddd;
		border-radius: 3px;
		background: white;
		font-size: 0.9rem;
		cursor: pointer;
	}

	.export-btn {
		padding: 0.6rem 1rem;
		background: #1a5490;
		color: white;
		border: none;
		border-radius: 3px;
		cursor: pointer;
		font-size: 0.9rem;
		font-weight: 600;
		transition: background 0.2s;
	}

	.export-btn:hover {
		background: #0d3a5c;
	}

	.table-container {
		overflow-x: auto;
		background: white;
		border-radius: 4px;
		border: 1px solid #ddd;
	}

	.inventory-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.85rem;
	}

	.inventory-table thead {
		background: #f0f0f0;
		border-bottom: 2px solid #ddd;
		position: sticky;
		top: 0;
	}

	.inventory-table th {
		padding: 0.75rem;
		text-align: left;
		font-weight: 600;
		color: #333;
		cursor: pointer;
		user-select: none;
		white-space: nowrap;
		border-right: 1px solid #ddd;
	}

	.inventory-table th:last-child {
		border-right: none;
	}

	.inventory-table th.numeric {
		text-align: right;
	}

	.inventory-table th:hover {
		background: #e0e0e0;
	}

	.inventory-table td {
		padding: 0.6rem 0.75rem;
		border-right: 1px solid #eee;
		border-bottom: 1px solid #eee;
	}

	.inventory-table td:last-child {
		border-right: none;
	}

	.inventory-table tbody tr:hover {
		background: #f9f9f9;
	}

	.inventory-table tbody tr.magic {
		background: #f0f4ff;
	}

	.inventory-table tbody tr.magic:hover {
		background: #e5ecff;
	}

	.numeric {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	.id-cell {
		font-family: monospace;
		font-size: 0.8rem;
		color: #666;
	}

	.pc-cell {
		font-weight: 600;
		color: #1a5490;
	}

	.location-cell {
		color: #666;
		text-transform: capitalize;
	}

	.category-cell {
		color: #555;
		font-weight: 500;
	}

	.description-cell {
		color: #333;
	}

	.aura-strength-cell {
		font-weight: 500;
		color: #b8860b;
	}

	.aura-type-cell {
		color: #7a4ba8;
		font-size: 0.8rem;
	}

	.origin-cell {
		color: #666;
		font-size: 0.85rem;
	}

	.tags-cell {
		font-size: 0.8rem;
	}

	.tag-list {
		display: inline-block;
		background: #f0f0f0;
		padding: 0.2rem 0.5rem;
		border-radius: 2px;
		color: #666;
	}

	.empty-state {
		padding: 2rem;
		text-align: center;
		color: #999;
		background: white;
		border-radius: 4px;
	}
</style>
