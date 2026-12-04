import { error } from '@sveltejs/kit';
import { isDMTab } from '$lib/dmTabs';

export function load({ params }) {
	// `overview` lives at `dm` and `inventory` has its own route next to its POST endpoint.
	if (!isDMTab(params.tab) || params.tab === 'overview' || params.tab === 'inventory') {
		error(404, `Unknown DM View tab "${params.tab}"`);
	}
	return { tab: params.tab };
}
