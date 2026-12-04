import { loadAllCharacters } from '$lib/server/characters';
import { listAllItemTags } from '$lib/server/dmInventory';
import { loadDMMetadata } from '$lib/server/dmMetadata';

export async function load({ params }) {
	const characters = await loadAllCharacters(params.party);
	const dmMetadata = await loadDMMetadata(params.party);
	/** Tags used anywhere, in any party, to suggest while editing items. */
	const knownTags = await listAllItemTags();
	return { characters, dmMetadata, knownTags };
}
