/** DM View tabs. Each has its own URL: `dm` for overview, `dm/<id>` for the rest. */
export const dmTabs = [
	{ id: 'overview', label: 'Overview' },
	{ id: 'skills', label: 'Skills' },
	{ id: 'combat', label: 'Combat' },
	{ id: 'social', label: 'Social' },
	{ id: 'languages', label: 'Languages' },
	{ id: 'spells', label: 'Spells' },
	{ id: 'inventory', label: 'Inventory' }
] as const;

export type DMTab = (typeof dmTabs)[number]['id'];

export function isDMTab(value: string): value is DMTab {
	return dmTabs.some((tab) => tab.id === value);
}
