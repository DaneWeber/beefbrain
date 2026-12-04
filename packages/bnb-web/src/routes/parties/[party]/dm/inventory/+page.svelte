<script lang="ts">
	import DMView from '$lib/components/DMView.svelte';

	let { data } = $props();
</script>

<DMView {data} activeTab="inventory" />
