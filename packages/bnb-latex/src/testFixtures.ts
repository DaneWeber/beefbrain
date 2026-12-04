import { readFileSync } from 'fs'
import { resolve } from 'path'

const FIXTURES = resolve(__dirname, '../tests/fixtures')

/**
 * A character sheet frozen under tests/fixtures, so editing the real campaign
 * data cannot break the tests. Test-only: not exported from the package.
 */
export function readFixture(slug: string): string {
  return readFileSync(resolve(FIXTURES, `${slug}.bnb.yaml`), 'utf-8')
}
