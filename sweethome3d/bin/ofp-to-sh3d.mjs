#!/usr/bin/env node
// Converts an OFP file to a Sweet Home 3D .sh3d file.
//
// Usage: node bin/ofp-to-sh3d.mjs <in.ofp.json> [-o out.sh3d]
//   Writes the .sh3d and, beside it, <name>.notes.txt listing what was
//   approximated or left out.
// Exit: 0 written; 2 could not run (bad arguments, unreadable input, not an
// OFP document, output not writable).

import { readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { convert } from '../src/ofp-to-sh3d.mjs'
import { writeZip } from '../src/zip.mjs'
import { parseArgs, notesPath } from './sh3d-to-ofp.mjs'

export function convertFile (inPath, outPath, options) {
  const doc = JSON.parse(readFileSync(inPath, 'utf8'))
  const result = convert(doc, options)
  writeFileSync(outPath, writeZip(result.entries))
  writeFileSync(notesPath(outPath), `${basename(inPath)}\n${result.notes.map(n => n + '\n').join('')}`)
  return result
}

function main (argv) {
  const { inputs, out, ok } = parseArgs(argv.slice(2))
  if (!ok) {
    console.error('usage: ofp-to-sh3d.mjs <in.ofp.json> [-o out.sh3d]')
    return 2
  }
  const inPath = inputs[0]
  const outPath = out ?? inPath.replace(/\.ofp\.json$|\.json$/i, '') + '.sh3d'
  let result
  try {
    result = convertFile(inPath, outPath)
  } catch (e) {
    console.error(`cannot convert ${inPath}: ${e.message}`)
    return 2
  }
  console.log(`${basename(inPath)} -> ${basename(outPath)}: ${result.entries.length} entries, notes ${result.notes.length}`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv)
