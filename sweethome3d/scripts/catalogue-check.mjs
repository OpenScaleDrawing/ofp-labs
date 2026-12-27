// Checks this converter against an installed Sweet Home 3D furniture
// catalogue, read in place and never copied.
//
//   SH3D_CATALOGUE=<Furniture.jar, or a DefaultFurnitureCatalog.properties> node scripts/catalogue-check.mjs
//
// 1. Every piece the writer names (src/catalogue.mjs) is in the catalogue,
//    with the same model and icon paths. A miss fails: Sweet Home 3D would
//    not find that piece.
// 2. Every piece in the catalogue gets an OFP type from the reader's rules
//    (its catalogue id, then its tags; never its name). Pieces that come out as "other" are
//    listed by category: the gaps to add keywords for. A report, not a failure.
//
// Exit: 0 every writer piece found; 1 any missing or different; 2 the
// catalogue could not be read; 3 SKIPPED: SH3D_CATALOGUE not set.

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isZip, readZip } from '../bin/zip.mjs'
import { PIECES } from '../src/catalogue.mjs'
import { itemType } from '../src/sh3d-to-ofp.mjs'

const PROPS = 'com/eteks/sweethome3d/io/DefaultFurnitureCatalog.properties'

// Java .properties, as the catalogue uses them: key=value lines, \uXXXX escapes.
export function parseCatalogue (text) {
  const pieces = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z]+)#(\d+)\s*=\s*(.*)$/)
    if (!m) continue
    const value = m[3].replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, '$1')
    ;(pieces[m[2]] ??= {})[m[1]] = value
  }
  return Object.values(pieces).filter(p => p.id)
}

function main () {
  const path = process.env.SH3D_CATALOGUE
  if (!path) { console.log('SKIPPED  SH3D_CATALOGUE not set (Furniture.jar of a Sweet Home 3D install, or its catalogue .properties)'); return 3 }
  let text
  try {
    const bytes = readFileSync(path)
    if (isZip(bytes)) {
      const entry = readZip(bytes).get(PROPS)
      if (!entry) throw new Error(`no ${PROPS} in it`)
      text = entry.toString('latin1')
    } else text = bytes.toString('latin1')
  } catch (e) {
    console.log(`DID NOT RUN  ${existsSync(path) ? `${path}: ${e.message}` : `${path} not found`}`)
    return 2
  }
  const catalogue = parseCatalogue(text)
  if (!catalogue.length) { console.log(`DID NOT RUN  ${path}: no catalogue pieces read`); return 2 }
  const byId = new Map(catalogue.map(p => [p.id, p]))

  let missing = 0
  for (const p of Object.values(PIECES)) {
    const c = byId.get(p.catalogId)
    const problem = !c ? 'not in the catalogue'
      : c.model?.replace(/^\//, '') !== p.model ? `model is ${c.model}`
        : c.icon?.replace(/^\//, '') !== p.icon ? `icon is ${c.icon}` : undefined
    if (problem) { missing++; console.log(`FAIL  ${p.catalogId}: ${problem}`) }
  }
  console.log(`${Object.keys(PIECES).length - missing} of ${Object.keys(PIECES).length} writer pieces found as named`)

  const types = new Map(), gaps = new Map()
  for (const c of catalogue) {
    const type = c.doorOrWindow === 'true' ? '(door or window)' : itemType({ catalogId: c.id, tags: c.tags })
    types.set(type, (types.get(type) ?? 0) + 1)
    if (type === 'other') {
      const cat = c.category ?? '(no category)'
      if (!gaps.has(cat)) gaps.set(cat, [])
      gaps.get(cat).push(c.name ?? c.id)
    }
  }
  console.log(`\n${catalogue.length} catalogue pieces typed:`)
  for (const [t, n] of [...types].sort((a, b) => b[1] - a[1])) console.log(`  ${t} ${n}`)
  console.log(`\nTyped "other" (${types.get('other') ?? 0}), by category:`)
  for (const [cat, names] of [...gaps].sort()) console.log(`  ${cat}: ${names.join(', ')}`)
  return missing ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main()
  } catch (e) {
    console.log(`DID NOT RUN  ${e.stack ?? e}`)
    process.exitCode = 2
  }
}
