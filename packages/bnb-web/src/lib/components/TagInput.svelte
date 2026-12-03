<script lang="ts">
	/**
	 * A list of tags as removable chips, plus a text box that suggests tags
	 * already in use. Typing a comma, pressing Enter, picking a suggestion or
	 * leaving the box adds what was typed.
	 */
	interface Props {
		tags: string[];
		suggestions: string[];
		/** Id for the text box, so a <label for> can name it. */
		id: string;
		placeholder?: string;
		describedBy?: string;
	}

	let {
		tags = $bindable(),
		suggestions,
		id,
		placeholder = 'add a tag…',
		describedBy
	}: Props = $props();

	let text = $state('');
	let input: HTMLInputElement | undefined = $state();

	const listId = $derived(`${id}-suggestions`);
	const offered = $derived(suggestions.filter((tag) => !tags.includes(tag)));

	function add(raw: string) {
		const fresh = raw
			.split(',')
			.map((tag) => tag.trim())
			.filter((tag) => tag && !tags.includes(tag));
		if (fresh.length > 0) tags = [...tags, ...new Set(fresh)];
	}

	function remove(tag: string) {
		tags = tags.filter((t) => t !== tag);
		input?.focus();
	}

	function oninput(event: Event & { currentTarget: HTMLInputElement }) {
		const value = event.currentTarget.value;
		text = value;
		// Picking from the suggestion list replaces the text in one step.
		if ((event as unknown as InputEvent).inputType === 'insertReplacementText') {
			add(value);
			text = '';
			return;
		}
		const comma = value.lastIndexOf(',');
		if (comma !== -1) {
			add(value.slice(0, comma));
			text = value.slice(comma + 1).trimStart();
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && text.trim()) {
			// Add the tag rather than submit the form around us.
			event.preventDefault();
			add(text);
			text = '';
		} else if (event.key === 'Backspace' && !text && tags.length > 0) {
			tags = tags.slice(0, -1);
		}
	}

	function onblur() {
		add(text);
		text = '';
	}
</script>

<div class="tag-input">
	{#each tags as tag (tag)}
		<span class="chip">
			{tag}
			<button type="button" onclick={() => remove(tag)} aria-label={`Remove tag ${tag}`}>×</button>
		</span>
	{/each}
	<input
		{id}
		bind:this={input}
		value={text}
		{oninput}
		{onkeydown}
		{onblur}
		list={listId}
		{placeholder}
		autocomplete="off"
		aria-describedby={describedBy}
	/>
	<datalist id={listId}>
		{#each offered as tag (tag)}
			<option value={tag}></option>
		{/each}
	</datalist>
</div>

<style>
	.tag-input {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem;
		padding: 0.2rem 0.3rem;
		border: 1px solid #ccc;
		border-radius: 3px;
		background: white;
		font-weight: normal;
	}
	.tag-input:focus-within {
		outline: 2px solid #1a5490;
		outline-offset: -1px;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.15rem;
		background: #e8eef6;
		color: #1a3d63;
		border-radius: 10px;
		padding: 0.05rem 0.2rem 0.05rem 0.5rem;
		font-size: 0.8rem;
	}
	.chip button {
		border: none;
		background: none;
		cursor: pointer;
		color: #557;
		font-size: 0.9rem;
		line-height: 1;
		padding: 0 0.2rem;
	}
	.chip button:hover {
		color: #c62828;
	}
	input {
		flex: 1;
		min-width: 6rem;
		border: none;
		outline: none;
		font: inherit;
		font-size: 0.88rem;
		padding: 0.15rem 0.2rem;
	}
</style>
