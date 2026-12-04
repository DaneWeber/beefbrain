import { cp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

const fixturesDir = resolve(import.meta.dirname, 'fixtures', 'parties');
const targetDir = resolve(import.meta.dirname, '..', '.playwright-data', 'parties');

// Every party the e2e tests see is a frozen copy under tests/fixtures, never
// the real data directory, so editing the campaign cannot break the tests.
//
// - Two parties, so the party switcher has something to switch between.
// - Landorf's items carry unique IDs and Runa's still carry prices, so the DM
//   view exercises both the metadata lookup and the missing-ID warning.
// - DM metadata is party-scoped, so it lives in beefy-boys/dm.
await rm(targetDir, { recursive: true, force: true });
await cp(fixturesDir, targetDir, { recursive: true });
