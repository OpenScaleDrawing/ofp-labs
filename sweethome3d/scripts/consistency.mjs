// Checks that the writer and the reader agree. Not a round-trip guarantee:
// with no Sweet Home 3D to open the files, this is the only check of the
// writer there is. Both files of each pair are reduced to world geometry by
// one normaliser (src/normalise.mjs) and compared within 1 mm, 0.01 degrees
// and 1% for areas; what the writer cannot carry is not compared.
//
// OFP_SH3D_TEST_FLIP_SASH=1 makes the writer put every leaf on the wrong
// side (its flipSash option), so a test can show this check fails.
//
//   OFP inputs:  OFP -> SH3D -> OFP, comparing the two OFP documents.
//   SH3D inputs: SH3D -> OFP -> SH3D -> OFP, comparing the two OFP documents.
//
// Usage: node scripts/consistency.mjs [--ofp <dir>]... [--sh3d <dir>]...
//   Default: --ofp test/fixtures/ofp --sh3d test/fixtures/sh3d. A folder's
//   OFP inputs are its *.json files; its SH3D inputs its *.xml and *.sh3d.
// Exit: 0 every pair agrees; 1 a difference; 2 an input folder is missing or
// holds no inputs, or an input cannot be read.

import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { convert as toSh3d } from '../src/ofp-to-sh3d.mjs'
import { convert as toOfp } from '../src/sh3d-to-ofp.mjs'
import { normalise, compare } from '../src/normalise.mjs'
import { readHomeXml } from '../bin/sh3d-to-ofp.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export class DidNotRun extends Error {}
const writeOptions = () => ({ flipSash: process.env.OFP_SH3D_TEST_FLIP_SASH === '1' })

function inputs (dir, pattern) {
  let names
  try {
    names = readdirSync(dir)
  } catch (e) {
    throw new DidNotRun(`cannot list ${dir}: ${e.message}`)
  }
  const files = names.filter(n => pattern.test(n)).sort()
  if (!files.length) throw new DidNotRun(`${dir} holds no inputs`)
  return files.map(n => join(dir, n))
}

// Returns [{ file, direction, diffs }].
export function checkOfp (file) {
  let a
  try {
    a = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new DidNotRun(`${file}: ${e.message}`)
  }
  const b = toOfp(toSh3d(a, writeOptions()).xml).ofp
  return { file, direction: 'OFP -> SH3D -> OFP', diffs: compare(normalise(a), normalise(b)) }
}

export function checkSh3d (file) {
  let xml
  try {
    xml = readHomeXml(file).xml
  } catch (e) {
    throw new DidNotRun(`${file}: ${e.message}`)
  }
  const first = toOfp(xml).ofp
  const second = toOfp(toSh3d(first, writeOptions()).xml).ofp
  return { file, direction: 'SH3D -> OFP -> SH3D -> OFP', diffs: compare(normalise(first), normalise(second)) }
}

export function run ({ ofp = [], sh3d = [] }) {
  const results = []
  for (const dir of ofp) for (const f of inputs(dir, /\.json$/)) results.push(checkOfp(f))
  for (const dir of sh3d) for (const f of inputs(dir, /\.(xml|sh3d)$/)) results.push(checkSh3d(f))
  if (!results.length) throw new DidNotRun('no inputs')
  return results
}

function parse (args) {
  const dirs = { ofp: [], sh3d: [] }
  for (let i = 0; i < args.length; i++) {
    const kind = { '--ofp': 'ofp', '--sh3d': 'sh3d' }[args[i]]
    if (!kind || !args[i + 1]) throw new DidNotRun('usage: consistency.mjs [--ofp <dir>]... [--sh3d <dir>]...')
    dirs[kind].push(args[++i])
  }
  if (!dirs.ofp.length && !dirs.sh3d.length) return { ofp: [join(ROOT, 'test/fixtures/ofp')], sh3d: [join(ROOT, 'test/fixtures/sh3d')] }
  return dirs
}

function main () {
  const results = run(parse(process.argv.slice(2)))
  let failed = 0
  for (const r of results) {
    if (r.diffs.length) {
      failed++
      console.log(`DIFF  ${relative(process.cwd(), r.file)} (${r.direction})`)
      for (const d of r.diffs.slice(0, 30)) console.log(`      ${d}`)
      if (r.diffs.length > 30) console.log(`      ... ${r.diffs.length - 30} more`)
    } else console.log(`SAME  ${relative(process.cwd(), r.file)} (${r.direction})`)
  }
  console.log(`${results.length - failed} agree, ${failed} differ`)
  return failed ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main()
  } catch (e) {
    console.error(e instanceof DidNotRun ? `DID NOT RUN: ${e.message}` : e)
    process.exitCode = 2
  }
}
