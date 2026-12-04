import { expect, test, type Page } from '@playwright/test';
import { copyFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

async function openInventoryTab(page: Page, party: string) {
	// Wait for the network to settle so the page has hydrated before tests interact with it.
	await page.goto(`/parties/${party}/dm/inventory`, { waitUntil: 'networkidle' });
	await expect(page.locator('.inventory-table')).toBeVisible();
}

test('reaches the inventory from the DM View tabs', async ({ page }) => {
	await page.goto('/parties/beefy-boys/dm');
	await page.getByRole('link', { name: 'Inventory' }).click();

	await expect(page).toHaveURL('/parties/beefy-boys/dm/inventory');
	await expect(page.locator('.inventory-table')).toBeVisible();
});

test('keeps inventory filters across a refresh', async ({ page }) => {
	await openInventoryTab(page, 'beefy-boys');

	const [pcFilter, , categoryFilter] = await page.locator('.filter-select').all();
	await pcFilter.selectOption('Landorf');
	await expect(page).toHaveURL('/parties/beefy-boys/dm/inventory?pc=Landorf');
	const category = (await page
		.locator('.inventory-table tbody .category-cell')
		.first()
		.textContent())!;
	await categoryFilter.selectOption(category);
	await expect(page).toHaveURL(
		`/parties/beefy-boys/dm/inventory?${new URLSearchParams({ pc: 'Landorf', category })}`
	);

	await page.reload();

	await expect(pcFilter).toHaveValue('Landorf');
	await expect(categoryFilter).toHaveValue(category);
	const pcCells = page.locator('.inventory-table tbody .pc-cell');
	await expect(pcCells.first()).toBeVisible();
	for (const text of await pcCells.allTextContents()) expect(text.trim()).toBe('Landorf');
});

test('enriches the DM inventory from the party-scoped metadata file', async ({ page }) => {
	await openInventoryTab(page, 'beefy-boys');

	// Item 209 is only described this richly in beefy-boys' item-metadata.yaml:
	// the character YAML carries the ID, not the value or aura.
	const row = page.locator('.inventory-table tbody tr', {
		has: page.locator('.id-cell', { hasText: /^209$/ })
	});

	await expect(row.locator('.description-cell').nth(1)).toHaveText('Bastard Sword +2 Giant-Bane');
	await expect(row.locator('.aura-strength-cell')).toHaveText('moderate');
	await expect(row.locator('.aura-type-cell')).toHaveText('transmutation');
	await expect(row.locator('td.numeric').nth(2)).toHaveText('18335');
});

test('warns about items that have no unique ID', async ({ page }) => {
	await openInventoryTab(page, 'beefy-boys');

	// Runa's inventory rows still carry prices where the ID belongs.
	const warning = page.getByRole('status').filter({ hasText: 'Missing item IDs:' });
	await expect(warning).toContainText('no unique ID');
	await expect(warning).toContainText('Runa Frostwhisper');

	// Those rows render a dash rather than a negative placeholder ID.
	const runaRow = page.locator('.inventory-table tbody tr', {
		has: page.locator('.pc-cell', { hasText: 'Runa Frostwhisper' })
	});
	await expect(runaRow.first().locator('.id-cell .no-id')).toHaveText('—');
	await expect(page.locator('.inventory-table .id-cell', { hasText: '-1' })).toHaveCount(0);
});

test('keeps the warning when the view is filtered', async ({ page }) => {
	await openInventoryTab(page, 'beefy-boys');

	// The warning describes the party's data, so narrowing the view to rows that
	// all have IDs must not imply the problem is gone.
	await page.locator('.filter-select').first().selectOption('Landorf');

	await expect(page.getByRole('status').filter({ hasText: 'Missing item IDs:' })).toBeVisible();
});

test('does not apply one party metadata to another', async ({ page }) => {
	await openInventoryTab(page, 'brainy-boys');

	// Brainy Boys have no metadata file of their own, so nothing may leak in from
	// Beefy Boys even though both would share item IDs.
	await expect(page.locator('.inventory-table tbody tr')).toHaveCount(0);
	await expect(page.getByText('Bastard Sword +2 Giant-Bane')).toHaveCount(0);

	// No items at all means nothing to warn about.
	await expect(page.getByRole('status').filter({ hasText: 'Missing item IDs:' })).toHaveCount(0);
});

test.describe('editing the DM inventory', () => {
	// These tests only write Runa's file and the metadata: live-editing.e2e.ts
	// rewrites Landorf's fixture from another worker at the same time.
	// Runa's copy is frozen from before IDs were assigned, so her rows still carry prices.
	const sourceDir = resolve(process.cwd(), '../../data/parties/beefy-boys');
	const fixtureDir = resolve(process.cwd(), '.playwright-data/parties/beefy-boys');

	test.beforeEach(async () => {
		await copyFile(
			resolve(process.cwd(), 'tests/fixtures/runa-frostwhisper.bnb.yaml'),
			resolve(fixtureDir, 'runa-frostwhisper.bnb.yaml')
		);
		await copyFile(
			resolve(sourceDir, 'dm/item-metadata.yaml'),
			resolve(fixtureDir, 'dm/item-metadata.yaml')
		);
	});

	// The warning and the editor's ID hint both use role=status.
	const missingIdWarning = (page: Page) =>
		page.getByRole('status').filter({ hasText: 'Missing item IDs:' });

	function rowFor(page: Page, pc: string, name: string) {
		return page
			.locator('.inventory-table tbody tr', {
				has: page.locator('.pc-cell', { hasText: pc })
			})
			.filter({ has: page.locator('.description-cell').first().getByText(name, { exact: true }) });
	}

	test('assigns IDs to every row missing one, keeping prices as values', async ({ page }) => {
		await openInventoryTab(page, 'beefy-boys');
		page.once('dialog', (dialog) => dialog.accept());
		await missingIdWarning(page)
			.getByRole('button', { name: /Assign IDs to \d+/ })
			.click();

		await expect(page.getByText(/Assigned IDs \d+–\d+ to \d+ items\./)).toBeVisible();
		await expect(missingIdWarning(page)).toHaveCount(0);

		const breastplate = rowFor(page, 'Runa Frostwhisper', 'Mithril Breastplate MW');
		await expect(breastplate.locator('.id-cell')).toHaveText(/^\s*\d+\s*$/);
		await expect(breastplate.locator('td.numeric').nth(2)).toHaveText('4200');

		const yaml = await readFile(resolve(fixtureDir, 'runa-frostwhisper.bnb.yaml'), 'utf-8');
		expect(yaml).not.toMatch(/Mithril Breastplate MW, 1, armor, 15 lbs, 4200 gp/);
	});

	test('adds a new item to a character', async ({ page }) => {
		await openInventoryTab(page, 'beefy-boys');
		await page.getByRole('button', { name: '+ Add item' }).click();

		const editor = page.getByRole('form', { name: 'Add item' });
		await editor.getByLabel('Character').selectOption({ label: 'Runa Frostwhisper' });
		await editor.getByRole('combobox', { name: 'Location', exact: true }).selectOption('pack');
		await editor.getByLabel('Name', { exact: true }).fill('Cloak of Resistance +1');
		await editor.getByRole('combobox', { name: 'Category', exact: true }).selectOption('gear');
		await editor.getByLabel('Weight (each)').fill('1');
		await editor.getByLabel(/^Tags/).fill('magic, shoulders-slot');
		await editor.getByLabel('Market value (gp, each)').fill('1000');
		await editor.getByLabel('Aura strength').selectOption('faint');
		await editor.getByRole('combobox', { name: 'Aura type' }).selectOption('psychokinesis');
		await editor.getByLabel('Origin').fill('Frost giant hoard');
		await editor.getByRole('button', { name: 'Add item' }).click();

		await expect(
			page.getByText(/Added "Cloak of Resistance \+1" \(ID \d+\) to Runa/)
		).toBeVisible();
		const row = rowFor(page, 'Runa Frostwhisper', 'Cloak of Resistance +1');
		await expect(row.locator('.origin-cell')).toHaveText('Frost giant hoard');
		await expect(row.locator('.aura-strength-cell')).toHaveText('faint');
		await expect(row.locator('.aura-type-cell')).toHaveText('psychokinesis');
	});

	test('tags, recategorizes and moves several selected items at once', async ({ page }) => {
		await openInventoryTab(page, 'beefy-boys');
		await rowFor(page, 'Runa Frostwhisper', 'Dagger').getByRole('checkbox').check();
		await rowFor(page, 'Runa Frostwhisper', 'Throwing Axe').getByRole('checkbox').check();

		const bar = page.getByRole('region', { name: 'Change selected items' });
		await expect(bar).toContainText('2 items selected');

		await bar.getByLabel('Add tag').fill('thrown');
		await bar.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page.getByText('Tagged 2 items "thrown".')).toBeVisible();
		await expect(rowFor(page, 'Runa Frostwhisper', 'Dagger').locator('.tags-cell')).toHaveText(
			'thrown'
		);

		await bar.getByLabel('Category', { exact: true }).selectOption('New category…');
		await bar.getByLabel('New category').fill('sidearm');
		await bar.getByRole('button', { name: 'Set' }).click();
		await expect(page.getByText('Set category "sidearm" on 2 items.')).toBeVisible();

		await bar.getByLabel('Move to', { exact: true }).selectOption({ label: 'Runa Frostwhisper' });
		await bar.getByLabel('Move to location').selectOption('pack');
		await bar.getByRole('button', { name: 'Move', exact: true }).click();
		await expect(page.getByText('Moved 2 items to Runa Frostwhisper / pack.')).toBeVisible();
		await expect(rowFor(page, 'Runa Frostwhisper', 'Dagger').locator('.location-cell')).toHaveText(
			'pack'
		);
		await expect(bar).toHaveCount(0);

		const yaml = await readFile(resolve(fixtureDir, 'runa-frostwhisper.bnb.yaml'), 'utf-8');
		expect(yaml).toMatch(/pack:[\s\S]*- \[Dagger, 1, sidearm, 1 lb, 2 gp, \{[^}]*\}, \[thrown\]\]/);
	});

	test('suggests tags already used in any party', async ({ page }) => {
		await openInventoryTab(page, 'beefy-boys');
		await page.getByRole('button', { name: '+ Add item' }).click();
		const editor = page.getByRole('form', { name: 'Add item' });
		await expect(
			editor.locator('datalist#editor-tags-suggestions option[value="light-armor"]')
		).toHaveCount(1);

		await editor.getByLabel(/^Tags/).fill('magic, ranged');
		await editor.getByLabel(/^Tags/).blur();
		await expect(editor.getByRole('button', { name: 'Remove tag magic' })).toBeVisible();
		await expect(editor.getByRole('button', { name: 'Remove tag ranged' })).toBeVisible();
		// A tag already chosen is no longer suggested.
		await expect(
			editor.locator('datalist#editor-tags-suggestions option[value="ranged"]')
		).toHaveCount(0);
	});

	test('will not reuse an ID another item already has', async ({ page }) => {
		await openInventoryTab(page, 'beefy-boys');
		await rowFor(page, 'Runa Frostwhisper', 'Dagger')
			.getByRole('button', { name: /^Edit/ })
			.click();

		const editor = page.getByRole('form', { name: 'Edit item' });
		await editor.getByLabel('Item ID').fill('209');
		await expect(editor.locator('#editor-id-status')).toContainText('Already used by Landorf');
		await expect(editor.getByRole('button', { name: 'Save' })).toBeDisabled();
	});

	test('links an item to DM notes already on file for its new ID', async ({ page }) => {
		await openInventoryTab(page, 'beefy-boys');
		await rowFor(page, 'Runa Frostwhisper', 'Dagger')
			.getByRole('button', { name: /^Edit/ })
			.click();

		// ID 1 has notes in the metadata, but its item isn't in this fixture party.
		const editor = page.getByRole('form', { name: 'Edit item' });
		await editor.getByLabel('Item ID').fill('1');
		await expect(editor.locator('#editor-id-status')).toContainText('link');

		let dialogText = '';
		page.once('dialog', (dialog) => {
			dialogText = dialog.message();
			void dialog.accept();
		});
		await editor.getByRole('button', { name: 'Save' }).click();

		await expect(page.getByText(/linked to the existing DM notes/)).toBeVisible();
		expect(dialogText).toContain("Heward's Handy Haversack");
		const row = page.locator('.inventory-table tbody tr', {
			has: page.locator('.id-cell', { hasText: /^\s*1\s*$/ })
		});
		await expect(row.locator('.description-cell').nth(1)).toHaveText("Heward's Handy Haversack");
	});
});
