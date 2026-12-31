// @ts-check
// A closed detection rule may not ship before its flag is marked as one (lead, 30.12): the binding conditions are in
// apps/private/README.md. No closed rule exists yet, so this is red on the first one until the change that adds it also
// marks the flag on every surface and replaces this test with one that checks the mark.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
/** @param {string} dir */
const rulesIn = (dir) => !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { recursive: true, withFileTypes: false })
  .map(String).filter((f) => /\.(mjs|cjs|js|ts|json)$/.test(f) && !/\.test\./.test(f))

const found = rulesIn(path.join(root, 'apps', 'private'))
if (found.length) {
  console.error(`FAIL apps/private holds ${found.length} file(s), and no flag is marked "unpublished rule" yet. Before a closed rule ships: mark its flag on every surface and replace this test with one that checks the mark (apps/private/README.md, "A flag set by an unpublished rule").`)
  process.exit(1)
}
console.log('ok no closed rule exists; the first one must bring the mark on its flag')
