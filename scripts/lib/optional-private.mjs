// @ts-check
// scripts/lib/optional-private.mjs: how public code loads a module the public copy does not carry
// (scripts/export-public.sh removes the private folders of apps/ and scripts/). No file there: null, and the caller runs
// without it. A file that is there and does not load still throws: a broken rule must not be read as an absent one.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * @param {'apps' | 'scripts'} area
 * @param {string} name the file inside that folder, such as 'my-rule.mjs'
 * @param {string} [root]
 * @returns {Promise<any>} the module, or null when the file is not there
 */
export async function loadPrivate (area, name, root = ROOT) {
  const file = path.join(root, area, 'private', name)
  if (!fs.existsSync(file)) return null
  return import(pathToFileURL(file).href)
}
