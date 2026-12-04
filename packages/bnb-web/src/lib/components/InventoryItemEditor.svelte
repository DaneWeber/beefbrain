<script lang="ts" module>
	export interface EditorCharacter {
		slug: string;
		name: string;
		locations: string[];
	}

	/** What the editor needs to judge a typed ID before the server does. */
	export interface IdContext {
		/** Every listed row with an ID: who holds it. */
		rowIds: Map<number, { key: string; label: string }>;
		/** DM notes on file, by whole ID (316.1 uses the notes of 316). */
		metadataDescriptions: Record<number, string>;
		nextId: number;
	}

	/** A standard item from the party's reference list, with how many IDs use it. */
	export interface EditorTemplate {
		key: string;
		description: string;
		marketValue: number;
		auraStrength: string;
		auraType: string;
		usedBy: number;
	}
</script>

<script lang="ts">
	import { base } from '$app/paths';
	import { onMount, untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { AURA_TYPES, isItemId, notesIdOf, type InventoryItem } from '$lib/inventory';
	import TagInput from './TagInput.svelte';

	interface Props {
		party: string;
		characters: EditorCharacter[];
		categories: string[];
		idContext: IdContext;
		templates: EditorTemplate[];
		/** Tags already in use, to suggest. */
		knownTags: string[];
		/** The row being edited, or null to add a new item. */
		item: InventoryItem | null;
		onDone: (message: string) => void;
		onCancel: () => void;
	}

	let {
		party,
		characters,
		categories,
		idContext,
		templates,
		knownTags,
		item,
		onDone,
		onCancel
	}: Props = $props();

	/** Select value meaning "type a new one" for locations, categories and standard items. */
	const NEW = '__new__';

	const AURA_STRENGTHS = ['none', 'faint', 'moderate', 'strong', 'overwhelming'];

	// The form is seeded once from the row (or blank). The parent re-creates the
	// editor for a different row, so later prop updates (such as the refresh
	// after saving) must not reset what the DM typed.
	const seed = untrack(() => ({
		slug: item?.slug ?? characters[0]?.slug ?? '',
		location: item?.location ?? characters[0]?.locations[0] ?? 'equipped',
		idText: item && item.itemId > 0 ? String(item.itemId) : '',
		name: item?.description ?? '',
		quantity: item?.quantity ?? 1,
		category: item?.category ?? 'gear',
		weight: item?.weightText ?? '0 lbs',
		tags: [...(item?.tags ?? [])],
		details: item?.detailLines ?? '',
		description: item?.trueDescription ?? '',
		marketValue: item?.marketValue ?? 0,
		auraStrength: item?.auraStrength ?? 'none',
		auraType: item?.auraType ?? 'universal',
		origin: item?.origin ?? '',
		dmNotes: item?.dmNotes ?? '',
		templateChoice: item?.templateKey ?? ''
	}));
	/** The row as the page showed it, for the server's stale-page check. */
	const original = untrack(() =>
		item
			? {
					key: item.key,
					ref: {
						slug: item.slug,
						location: item.location,
						index: item.index,
						id: item.itemId > 0 ? item.itemId : null,
						name: item.description
					},
					legacyPrice: item.legacyPrice
				}
			: null
	);

	let slug = $state(seed.slug);
	let locationChoice = $state(seed.location);
	let newLocation = $state('');
	let templateChoice = $state(seed.templateChoice);
	let newTemplateKey = $state('');
	let nameInput: HTMLInputElement | undefined = $state();
	let idText = $state(seed.idText);
	let name = $state(seed.name);
	let quantity = $state(seed.quantity);
	let categoryChoice = $state(seed.category);
	let newCategory = $state('');
	let weight = $state(seed.weight);
	let tags: string[] = $state(seed.tags);
	let details = $state(seed.details);
	let description = $state(seed.description);
	let marketValue = $state(seed.marketValue);
	let auraStrength = $state(seed.auraStrength);
	let auraType = $state(seed.auraType);
	// Keep an unlisted value already on file selectable rather than silently dropping it.
	const auraTypeOptions = $derived(
		(AURA_TYPES as readonly string[]).includes(auraType) ? AURA_TYPES : [...AURA_TYPES, auraType]
	);
	let origin = $state(seed.origin);
	let dmNotes = $state(seed.dmNotes);

	let saving = $state(false);
	let error: string | null = $state(null);

	$effect.pre(() => {
		const first = characters[0];
		slug = item?.slug ?? first?.slug ?? '';
		locationChoice = item?.location ?? first?.locations[0] ?? NEW;
		newLocation = '';
		templateChoice = item?.templateKey ?? '';
		newTemplateKey = '';
		idText = item && item.itemId > 0 ? String(item.itemId) : '';
		name = item?.description ?? '';
		quantity = item?.quantity ?? 1;
		categoryChoice = item?.category ?? 'gear';
		newCategory = '';
		weight = item?.weightText ?? '0 lbs';
		tags = [...(item?.tags ?? [])];
		details = item?.detailLines ?? '';
		description = item?.trueDescription ?? '';
		marketValue = item?.marketValue ?? 0;
		auraStrength = item?.auraStrength ?? 'none';
		auraType = item?.auraType ?? 'universal';
		origin = item?.origin ?? '';
		dmNotes = item?.dmNotes ?? '';
		error = null;
	});

	const originalId = original?.ref.id ?? null;
	const locationOptions = $derived(characters.find((c) => c.slug === slug)?.locations ?? []);
	// Changing character can leave the old choice meaningless; fall back to that
	// character's first location, or to typing one when they have none.
	const shownLocation = $derived(
		locationChoice === NEW || locationOptions.includes(locationChoice)
			? locationChoice
			: (locationOptions[0] ?? NEW)
	);
	const location = $derived(
		shownLocation === NEW ? newLocation.trim().toLowerCase().replace(/\s+/g, '-') : shownLocation
	);

	// Keep the row's own category selectable even when no other item uses it.
	const categoryOptions = $derived(
		categoryChoice === NEW || categories.includes(categoryChoice)
			? categories
			: [...categories, categoryChoice].sort()
	);
	const category = $derived(categoryChoice === NEW ? newCategory.trim() : categoryChoice);

	function slugify(text: string): string {
		return text
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '');
	}
	const suggestedTemplateKey = $derived(slugify(name));
	const templateKey = $derived(
		templateChoice === NEW ? newTemplateKey.trim() || suggestedTemplateKey : templateChoice
	);
	const chosenTemplate = $derived(templates.find((t) => t.key === templateChoice));

	/** Picking a standard item fills in what it defines; the DM can still adjust it for everyone. */
	function chooseTemplate(choice: string) {
		templateChoice = choice;
		const picked = templates.find((t) => t.key === choice);
		if (!picked) return;
		description = picked.description;
		marketValue = picked.marketValue;
		auraStrength = picked.auraStrength;
		auraType = picked.auraType;
	}

	onMount(() => nameInput?.focus());

	/** How the typed ID stands: blocks saving only when the server would refuse it anyway. */
	const idStatus = $derived.by((): { kind: 'ok' | 'warn' | 'error'; text: string } => {
		const text = idText.trim();
		if (!text) {
			return originalId === null
				? { kind: 'ok', text: `Will get the next free ID (${idContext.nextId}).` }
				: { kind: 'error', text: 'An ID can be changed but not removed.' };
		}
		const id = Number(text);
		if (!isItemId(id)) {
			return { kind: 'error', text: 'IDs are numbers of 1 or more, such as 316 or 316.1.' };
		}
		if (id === originalId) return { kind: 'ok', text: '' };
		const holder = idContext.rowIds.get(id);
		if (holder && holder.key !== original?.key) {
			return {
				kind: 'error',
				text: `Already used by ${holder.label}. Next free ID: ${idContext.nextId}.`
			};
		}
		const notesId = notesIdOf(id);
		const originalNotesId = originalId === null ? null : notesIdOf(originalId);
		const othersOnNotes = [...idContext.rowIds]
			.filter(([other, row]) => notesIdOf(other) === notesId && row.key !== original?.key)
			.map(([, row]) => row.label);
		if (notesId === originalNotesId) {
			return {
				kind: 'ok',
				text: othersOnNotes.length
					? `Free. Keeps sharing the DM notes of ${notesId} with ${othersOnNotes.join(', ')}.`
					: 'Free.'
			};
		}
		if (othersOnNotes.length) {
			return {
				kind: 'warn',
				text: `Will share the DM notes of ${notesId} with ${othersOnNotes.join(', ')}; the notes in this form are ignored.`
			};
		}
		if (notesId in idContext.metadataDescriptions) {
			const label = idContext.metadataDescriptions[notesId] || 'an unnamed item';
			return {
				kind: 'warn',
				text: `No item uses ID ${notesId}, but DM notes for "${label}" are on file under it. Saving will ask whether to link this item to those notes.`
			};
		}
		const originalShared =
			originalNotesId !== null &&
			[...idContext.rowIds].some(
				([other, row]) => notesIdOf(other) === originalNotesId && row.key !== original?.key
			);
		return {
			kind: 'ok',
			text:
				originalNotesId === null
					? 'Free.'
					: originalShared
						? `Free. The DM notes of ${originalNotesId} stay with the items still using them; this item gets a copy under ${notesId}.`
						: `Free. The DM notes for ID ${originalNotesId} will move to ${notesId}.`
		};
	});

	async function post(linkExistingMetadata: boolean): Promise<Response> {
		const payload = {
			action: original ? 'update' : 'add',
			ref: original?.ref,
			item: {
				slug,
				location: location.trim(),
				id: idText.trim() ? Number(idText.trim()) : null,
				name,
				quantity: Number(quantity),
				category,
				weight,
				tags,
				details
			},
			templateKey: templateKey || null,
			metadata: {
				description,
				marketValue: Number(marketValue),
				auraStrength,
				auraType,
				origin,
				dmNotes
			},
			linkExistingMetadata
		};
		return fetch(`${base}/parties/${party}/dm/inventory`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(payload)
		});
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (idStatus.kind === 'error') return;
		if (!location) {
			error = 'Give the new location a name.';
			return;
		}
		if (!category) {
			error = 'Give the new category a name.';
			return;
		}
		saving = true;
		error = null;
		try {
			let response = await post(false);
			let body = await response.json();
			if (response.status === 409 && body.code === 'needs-link') {
				if (!confirm(`${body.error}\n\nLink this item to those notes?`)) {
					error = 'Not saved. Choose a different ID, or save again and confirm the link.';
					return;
				}
				response = await post(true);
				body = await response.json();
			}
			if (!response.ok) {
				error = body.error ?? 'Save failed';
				return;
			}
			const owner = characters.find((c) => c.slug === body.slug)?.name ?? body.slug;
			const verb = original ? 'Saved' : 'Added';
			const linked = body.linkedExistingMetadata ? ', linked to the existing DM notes' : '';
			onDone(`${verb} "${name.trim()}" (ID ${body.id}) to ${owner} / ${body.location}${linked}.`);
			await invalidateAll();
		} catch (caught) {
			error = caught instanceof Error ? caught.message : String(caught);
		} finally {
			saving = false;
		}
	}
</script>

<form
	class="item-editor"
	onsubmit={save}
	onkeydown={(event) => {
		if (event.key === 'Escape' && !saving) onCancel();
	}}
	aria-label={original ? 'Edit item' : 'Add item'}
>
	<header>
		<h3>{original ? `Edit "${original.ref.name}"` : 'Add item'}</h3>
		{#if original?.legacyPrice}
			<span class="hint"
				>This row had "{original.legacyPrice}" where its ID belongs; that price is filled in as the
				market value below.</span
			>
		{/if}
	</header>

	<fieldset>
		<legend>On the character sheet</legend>
		<label>
			Character
			<select name="slug" bind:value={slug}>
				{#each characters as character (character.slug)}
					<option value={character.slug}>{character.name}</option>
				{/each}
			</select>
		</label>
		<label>
			Location
			<select
				name="location"
				value={shownLocation}
				onchange={(event) => (locationChoice = event.currentTarget.value)}
			>
				{#each locationOptions as option (option)}
					<option value={option}>{option}</option>
				{/each}
				<option value={NEW}>Add another location…</option>
			</select>
		</label>
		{#if shownLocation === NEW}
			<label>
				New location
				<input
					name="newLocation"
					bind:value={newLocation}
					placeholder="bag-of-holding"
					aria-describedby="editor-new-location-hint"
					required
				/>
				<span id="editor-new-location-hint" class="hint"
					>Lower-case words joined by hyphens{location && location !== newLocation.trim()
						? `; saved as "${location}"`
						: ''}.</span
				>
			</label>
		{/if}
		<label class="id-field">
			Item ID
			<input
				name="id"
				inputmode="decimal"
				bind:value={idText}
				placeholder={`auto (${idContext.nextId})`}
				aria-describedby="editor-id-status"
			/>
			<span id="editor-id-status" class="id-status {idStatus.kind}" role="status"
				>{idStatus.text}</span
			>
		</label>
		<label class="wide">
			Name
			<input name="name" bind:value={name} bind:this={nameInput} required />
		</label>
		<label>
			Quantity
			<input name="quantity" type="number" min="0" step="1" bind:value={quantity} required />
		</label>
		<label>
			Category
			<select name="category" bind:value={categoryChoice}>
				{#each categoryOptions as option (option)}
					<option value={option}>{option}</option>
				{/each}
				<option value={NEW}>Add another category…</option>
			</select>
		</label>
		{#if categoryChoice === NEW}
			<label>
				New category
				<input name="newCategory" bind:value={newCategory} placeholder="gear" required />
			</label>
		{/if}
		<label>
			Weight (each)
			<input name="weight" bind:value={weight} placeholder="2 lbs" />
		</label>
		<div class="field wide">
			<label for="editor-tags"
				>Tags <span class="hint">e.g. magic, waist-slot; suggestions come from every party</span
				></label
			>
			<TagInput id="editor-tags" bind:tags suggestions={knownTags} />
		</div>
		<label class="full">
			Properties &amp; effects
			<span class="hint"
				>one <code>key: value</code> per line, e.g. <code>damage: 1d8</code> or
				<code>abilities.charisma.cloak-enhancement: 2</code></span
			>
			<textarea
				name="details"
				rows={Math.min(8, Math.max(3, details.split('\n').length))}
				bind:value={details}></textarea>
		</label>
	</fieldset>

	<fieldset>
		<legend>DM notes (not on the player's sheet)</legend>
		<label class="wide">
			Standard item
			<select
				name="template"
				value={templateChoice}
				onchange={(event) => chooseTemplate(event.currentTarget.value)}
			>
				<option value="">None (this item only)</option>
				{#each templates as template (template.key)}
					<option value={template.key}>{template.description || template.key}</option>
				{/each}
				<option value={NEW}>New standard item from this…</option>
			</select>
			{#if templateChoice === NEW}
				<input
					name="templateKey"
					bind:value={newTemplateKey}
					placeholder={suggestedTemplateKey || 'silver-arrow'}
					aria-label="Standard item key"
				/>
				<span class="hint"
					>Other IDs can then share this description, value and aura. Key: <code
						>{templateKey || '…'}</code
					></span
				>
			{:else if chosenTemplate}
				<span class="hint"
					>Description, value and aura are shared by {chosenTemplate.usedBy}
					{chosenTemplate.usedBy === 1 ? 'item' : 'items'}; changing them here changes all. Origin
					and notes stay with this item.</span
				>
			{/if}
		</label>
		<label class="wide">
			True description
			<input name="description" bind:value={description} />
		</label>
		<label>
			Market value (gp, each)
			<input name="marketValue" type="number" min="0" step="any" bind:value={marketValue} />
		</label>
		<label>
			Aura strength
			<select name="auraStrength" bind:value={auraStrength}>
				{#each AURA_STRENGTHS as option (option)}
					<option value={option}>{option}</option>
				{/each}
			</select>
		</label>
		<label>
			Aura type
			<select name="auraType" bind:value={auraType}>
				{#each auraTypeOptions as option (option)}
					<option value={option}>{option}</option>
				{/each}
			</select>
		</label>
		<label class="wide">
			Origin
			<input name="origin" bind:value={origin} placeholder="Where it was found" />
		</label>
		<label class="full">
			DM notes
			<textarea name="dmNotes" rows="2" bind:value={dmNotes}></textarea>
		</label>
	</fieldset>

	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}

	<div class="actions">
		<button type="submit" class="btn-save" disabled={saving || idStatus.kind === 'error'}>
			{saving ? 'Saving…' : original ? 'Save' : 'Add item'}
		</button>
		<button type="button" class="btn-cancel" onclick={onCancel} disabled={saving}>Cancel</button>
	</div>
</form>

<style>
	.item-editor {
		background: white;
		border: 2px solid #1a5490;
		border-radius: 4px;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.75rem;
	}
	h3 {
		margin: 0;
		font-size: 1rem;
	}
	fieldset {
		border: 1px solid #ddd;
		border-radius: 4px;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
		gap: 0.6rem 0.9rem;
		padding: 0.6rem 0.9rem 0.9rem;
		margin: 0;
	}
	legend {
		font-weight: 600;
		font-size: 0.8rem;
		color: #555;
		padding: 0 0.3rem;
	}
	label {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		font-size: 0.78rem;
		font-weight: 600;
		color: #444;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.field.wide,
	label.wide {
		grid-column: span 2;
	}
	label.full {
		grid-column: 1 / -1;
	}
	label.id-field {
		grid-column: span 2;
	}
	input,
	select,
	textarea {
		font: inherit;
		font-weight: normal;
		font-size: 0.88rem;
		padding: 0.35rem 0.45rem;
		border: 1px solid #ccc;
		border-radius: 3px;
	}
	textarea {
		font-family: monospace;
		font-size: 0.82rem;
	}
	.hint {
		font-weight: normal;
		color: #777;
		font-size: 0.75rem;
	}
	.id-status {
		font-weight: normal;
		font-size: 0.75rem;
		min-height: 1em;
	}
	.id-status.ok {
		color: #2e7d32;
	}
	.id-status.warn {
		color: #9a6200;
	}
	.id-status.error {
		color: #c62828;
	}
	.error {
		margin: 0;
		color: #c62828;
		background: #fdecea;
		border: 1px solid #f5c2c0;
		border-radius: 3px;
		padding: 0.5rem 0.7rem;
	}
	.actions {
		display: flex;
		gap: 0.5rem;
	}
	.actions button {
		padding: 0.5rem 1rem;
		border-radius: 3px;
		border: 1px solid #1a5490;
		font-weight: 600;
		cursor: pointer;
	}
	.btn-save {
		background: #1a5490;
		color: white;
	}
	.btn-save:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.btn-cancel {
		background: white;
		color: #1a5490;
	}
	@media print {
		.item-editor {
			display: none;
		}
	}
</style>
