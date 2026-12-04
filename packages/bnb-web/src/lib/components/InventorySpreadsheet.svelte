<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { base } from '$app/paths';
	import { building } from '$app/environment';
	import { invalidateAll, replaceState } from '$app/navigation';
	import { page } from '$app/state';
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
			/** Tags used on items in any party, to suggest. */
			knownTags: string[];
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

	/** Tags to suggest: those used in any party plus any on these rows. */
	const allTags = $derived(
		Array.from(
			new Set([...(editing?.knownTags ?? []), ...items.flatMap((item) => item.tags)])
		).sort((a, b) => a.localeCompare(b))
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
	// Filters live in the query string so a refresh keeps them. Prerendered pages
	// have no query string to read (and SvelteKit forbids reading it while building).
	const filterParams = {
		pc: 'pc',
		location: 'location',
		category: 'category',
		search: 'q'
	} as const;
	const initialParams = building ? new URLSearchParams() : page.url.searchParams;
	let filterCategory = $state(initialParams.get(filterParams.category) ?? '');
	let filterPC = $state(initialParams.get(filterParams.pc) ?? '');
	let filterLocation = $state(initialParams.get(filterParams.location) ?? '');
	let searchText = $state(initialParams.get(filterParams.search) ?? '');

	$effect(() => {
		const values: Record<string, string> = {
			[filterParams.pc]: filterPC,
			[filterParams.location]: filterLocation,
			[filterParams.category]: filterCategory,
			[filterParams.search]: searchText
		};
		untrack(() => {
			const url = new URL(page.url);
			for (const [param, value] of Object.entries(values)) {
				if (value) url.searchParams.set(param, value);
				else url.searchParams.delete(param);
			}
			if (url.search !== page.url.search) replaceState(url, page.state);
		});
	});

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

	// ---- Selection, for changing several rows at once ----

	/**
	 * Selected rows by key, each with what the row was when selected. Keys are
	 * positions, so after any save a key can name a different row; only rows
	 * that still match stay selected.
	 */
	const selected = new SvelteMap<string, string>();
	let lastToggled: string | null = null;
	const rowSignature = (item: InventoryItem) => `${item.itemId}|${item.description}`;

	$effect.pre(() => {
		const byKey = new Map(items.map((item) => [item.key, rowSignature(item)]));
		untrack(() => {
			for (const [key, signature] of [...selected]) {
				if (byKey.get(key) !== signature) selected.delete(key);
			}
		});
	});

	const selectedItems = $derived(items.filter((item) => selected.has(item.key)));

	function setSelected(item: InventoryItem, on: boolean) {
		if (on) selected.set(item.key, rowSignature(item));
		else selected.delete(item.key);
	}

	/** Shift-click selects (or clears) everything shown between this row and the last one clicked. */
	function checkboxClicked(event: MouseEvent, item: InventoryItem) {
		const on = (event.currentTarget as HTMLInputElement).checked;
		const from = lastToggled ? sortedItems.findIndex((row) => row.key === lastToggled) : -1;
		const to = sortedItems.findIndex((row) => row.key === item.key);
		if (event.shiftKey && from !== -1 && to !== -1) {
			const [start, end] = from < to ? [from, to] : [to, from];
			for (const row of sortedItems.slice(start, end + 1)) setSelected(row, on);
		} else {
			setSelected(item, on);
		}
		lastToggled = item.key;
	}

	const allShownSelected = $derived(
		sortedItems.length > 0 && sortedItems.every((item) => selected.has(item.key))
	);
	const someShownSelected = $derived(sortedItems.some((item) => selected.has(item.key)));

	function toggleAllShown() {
		const on = !allShownSelected;
		for (const item of sortedItems) setSelected(item, on);
		lastToggled = null;
	}

	/** Select value meaning "type a new location" or "type a new category". */
	const NEW_OPTION = '__new__';
	let bulkSlug = $state('');
	let bulkLocationChoice = $state('');
	let bulkNewLocation = $state('');
	let bulkCategoryChoice = $state('');
	let bulkNewCategory = $state('');
	let bulkAddTag = $state('');
	let bulkRemoveTag = $state('');
	let bulkBusy = $state(false);

	const bulkCharacter = $derived(
		editing?.characters.find((c) => c.slug === bulkSlug) ?? editing?.characters[0]
	);
	const bulkLocationOptions = $derived(bulkCharacter?.locations ?? []);
	const bulkShownLocation = $derived(
		bulkLocationChoice === NEW_OPTION || bulkLocationOptions.includes(bulkLocationChoice)
			? bulkLocationChoice
			: (bulkLocationOptions[0] ?? NEW_OPTION)
	);
	const bulkLocation = $derived(
		bulkShownLocation === NEW_OPTION
			? bulkNewLocation.trim().toLowerCase().replace(/\s+/g, '-')
			: bulkShownLocation
	);
	const bulkShownCategory = $derived(
		bulkCategoryChoice === NEW_OPTION || categories.includes(bulkCategoryChoice)
			? bulkCategoryChoice
			: (categories[0] ?? NEW_OPTION)
	);
	const bulkCategory = $derived(
		bulkShownCategory === NEW_OPTION ? bulkNewCategory.trim() : bulkShownCategory
	);
	/** Tags on at least one selected row, with how many carry each. */
	const selectedTags = $derived.by(() => {
		const counts = new Map<string, number>();
		for (const item of selectedItems) {
			for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
		}
		return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
	});
	const shownRemoveTag = $derived(
		selectedTags.some(([tag]) => tag === bulkRemoveTag)
			? bulkRemoveTag
			: (selectedTags[0]?.[0] ?? '')
	);

	const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

	async function applyBulk(
		change: {
			move?: { slug: string; location: string };
			category?: string;
			addTags?: string[];
			removeTags?: string[];
		},
		describe: (changed: number) => string
	) {
		if (!editing || selectedItems.length === 0) return;
		bulkBusy = true;
		actionError = null;
		statusMessage = null;
		try {
			const response = await fetch(`${base}/parties/${editing.party}/dm/inventory`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					action: 'bulkUpdate',
					refs: selectedItems.map((item) => ({
						slug: item.slug,
						location: item.location,
						index: item.index,
						id: item.itemId > 0 ? item.itemId : null,
						name: item.description
					})),
					change
				})
			});
			const body = await response.json();
			if (!response.ok) {
				actionError = body.error ?? 'Changing the selected items failed';
				return;
			}
			// Moves renumber rows, so start the next change from a fresh selection.
			if (body.moved > 0) selected.clear();
			editorTarget = null;
			await invalidateAll();
			statusMessage = describe(body.changed);
		} catch (caught) {
			actionError = caught instanceof Error ? caught.message : String(caught);
		} finally {
			bulkBusy = false;
		}
	}

	function bulkMove() {
		if (!bulkCharacter) return;
		if (!bulkLocation) {
			actionError = 'Give the new location a name.';
			return;
		}
		const to = `${bulkCharacter.name} / ${bulkLocation}`;
		applyBulk({ move: { slug: bulkCharacter.slug, location: bulkLocation } }, (changed) =>
			changed === 0 ? `Already in ${to}.` : `Moved ${plural(changed, 'item')} to ${to}.`
		);
	}

	function bulkSetCategory() {
		const category = bulkCategory.trim();
		if (!category) return;
		applyBulk({ category }, (changed) =>
			changed === 0
				? `Already in category "${category}".`
				: `Set category "${category}" on ${plural(changed, 'item')}.`
		);
	}

	function bulkTagAdd() {
		const tag = bulkAddTag.trim();
		if (!tag) return;
		applyBulk({ addTags: [tag] }, (changed) => {
			bulkAddTag = '';
			return changed === 0
				? `Every selected item already has "${tag}".`
				: `Tagged ${plural(changed, 'item')} "${tag}".`;
		});
	}

	function bulkTagRemove() {
		const tag = shownRemoveTag;
		if (!tag) return;
		applyBulk(
			{ removeTags: [tag] },
			(changed) => `Removed "${tag}" from ${plural(changed, 'item')}.`
		);
	}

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
						knownTags={allTags}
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

	{#if editing && selectedItems.length > 0}
		<div class="bulk-bar no-print" role="region" aria-label="Change selected items">
			<div class="bulk-count">
				<strong>{plural(selectedItems.length, 'item')} selected</strong>
				<button type="button" class="link-btn" onclick={() => selected.clear()}>Clear</button>
			</div>
			<form
				class="bulk-group"
				onsubmit={(event) => {
					event.preventDefault();
					bulkMove();
				}}
			>
				<label for="bulk-character">Move to</label>
				<select
					id="bulk-character"
					value={bulkCharacter?.slug}
					onchange={(event) => (bulkSlug = event.currentTarget.value)}
				>
					{#each editing.characters as character (character.slug)}
						<option value={character.slug}>{character.name}</option>
					{/each}
				</select>
				<select
					aria-label="Move to location"
					value={bulkShownLocation}
					onchange={(event) => (bulkLocationChoice = event.currentTarget.value)}
				>
					{#each bulkLocationOptions as option (option)}
						<option value={option}>{option}</option>
					{/each}
					<option value={NEW_OPTION}>New location…</option>
				</select>
				{#if bulkShownLocation === NEW_OPTION}
					<input
						aria-label="New location"
						bind:value={bulkNewLocation}
						placeholder="bag-of-holding"
						size="14"
					/>
				{/if}
				<button type="submit" disabled={bulkBusy}>Move</button>
			</form>
			<form
				class="bulk-group"
				onsubmit={(event) => {
					event.preventDefault();
					bulkSetCategory();
				}}
			>
				<label for="bulk-category">Category</label>
				<select
					id="bulk-category"
					value={bulkShownCategory}
					onchange={(event) => (bulkCategoryChoice = event.currentTarget.value)}
				>
					{#each categories as option (option)}
						<option value={option}>{option}</option>
					{/each}
					<option value={NEW_OPTION}>New category…</option>
				</select>
				{#if bulkShownCategory === NEW_OPTION}
					<input
						aria-label="New category"
						bind:value={bulkNewCategory}
						placeholder="gear"
						size="10"
					/>
				{/if}
				<button type="submit" disabled={bulkBusy || !bulkCategory}>Set</button>
			</form>
			<form
				class="bulk-group"
				onsubmit={(event) => {
					event.preventDefault();
					bulkTagAdd();
				}}
			>
				<label for="bulk-add-tag">Add tag</label>
				<input
					id="bulk-add-tag"
					bind:value={bulkAddTag}
					list="bulk-tags"
					size="12"
					autocomplete="off"
				/>
				<datalist id="bulk-tags">
					{#each allTags as tag (tag)}
						<option value={tag}></option>
					{/each}
				</datalist>
				<button type="submit" disabled={bulkBusy || !bulkAddTag.trim()}>Add</button>
			</form>
			<form
				class="bulk-group"
				onsubmit={(event) => {
					event.preventDefault();
					bulkTagRemove();
				}}
			>
				<label for="bulk-remove-tag">Remove tag</label>
				<select
					id="bulk-remove-tag"
					value={shownRemoveTag}
					onchange={(event) => (bulkRemoveTag = event.currentTarget.value)}
					disabled={selectedTags.length === 0}
				>
					{#each selectedTags as [tag, count] (tag)}
						<option value={tag}>{tag} ({count})</option>
					{:else}
						<option value="">no tags</option>
					{/each}
				</select>
				<button type="submit" disabled={bulkBusy || !shownRemoveTag}>Remove</button>
			</form>
		</div>
	{/if}

	<div class="table-container">
		<table class="inventory-table">
			<thead>
				<tr>
					{#if editing}
						<th class="select-cell no-print">
							<input
								type="checkbox"
								checked={allShownSelected}
								indeterminate={someShownSelected && !allShownSelected}
								onchange={toggleAllShown}
								aria-label="Select all shown items"
							/>
						</th>
					{/if}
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
						class:selected={selected.has(item.key)}
						class:clickable={!!editing}
						onclick={(event) => rowClicked(event, item.key)}
						onkeydown={(event) => rowKeydown(event, item.key)}
						tabindex={editing ? 0 : undefined}
						aria-label={editing ? `Edit ${item.description} (${item.pcName})` : undefined}
					>
						{#if editing}
							<td class="select-cell no-print">
								<input
									type="checkbox"
									checked={selected.has(item.key)}
									onclick={(event) => checkboxClicked(event, item)}
									aria-label={`Select ${item.description} (${item.pcName})`}
								/>
							</td>
						{/if}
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
							<td colspan="16">{@render editor()}</td>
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
	.select-cell {
		width: 1.5rem;
		text-align: center;
		cursor: default;
	}
	.select-cell input {
		cursor: pointer;
	}
	.inventory-table tbody tr.selected,
	.inventory-table tbody tr.selected:hover {
		background: #fff8d6;
	}
	.bulk-bar {
		position: sticky;
		top: 0;
		z-index: 2;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1.25rem;
		background: #eef4fb;
		border: 1px solid #1a5490;
		border-radius: 4px;
		padding: 0.6rem 0.8rem;
		font-size: 0.85rem;
	}
	.bulk-count {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
	}
	.bulk-group {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		margin: 0;
	}
	.bulk-group label {
		font-weight: 600;
		color: #333;
	}
	.bulk-group input,
	.bulk-group select {
		font: inherit;
		padding: 0.25rem 0.4rem;
		border: 1px solid #bbb;
		border-radius: 3px;
		background: white;
	}
	.bulk-group button {
		padding: 0.25rem 0.7rem;
		border: 1px solid #1a5490;
		background: #1a5490;
		color: white;
		border-radius: 3px;
		font-weight: 600;
		cursor: pointer;
	}
	.bulk-group button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.link-btn {
		border: none;
		background: none;
		color: #1a5490;
		text-decoration: underline;
		cursor: pointer;
		padding: 0;
		font: inherit;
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
