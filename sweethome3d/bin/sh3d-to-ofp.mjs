#!/usr/bin/env node
// Converts a Sweet Home 3D file (.sh3d, or a bare Home.xml) to OFP.
//
// Usage: node bin/sh3d-to-ofp.mjs <in.sh3d | Home.xml> [-o out.ofp.json]
//   Writes the OFP file and, beside it, <name>.notes.txt listing what was
//   approximated or left out. Prints the element counts.
// Exit: 0 written; 2 could not run (bad arguments, unreadable input, not a
// Sweet Home 3D file, output not writable).

import { readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { convert, counts } from '../src/sh3d-to-ofp.mjs'
import { isZip, readZip } from '../src/zip.mjs'

// The Home.xml text of a .sh3d zip or of a bare XML file.
export function readHomeXml (path) {
  const bytes = readFileSync(path)
  if (!isZip(bytes)) return { xml: bytes.toString('utf8'), notes: [] }
  const entries = readZip(bytes)
  const xml = entries.get('Home.xml')
  if (!xml) throw new Error(`${path}: a zip with no Home.xml entry (files saved only in the older serialised form are not read)`)
  const others = [...entries.keys()].filter(n => n !== 'Home.xml' && n !== 'Home' && n !== 'ContentDigests')
  return { xml: xml.toString('utf8'), notes: others.length ? [`${others.length} embedded files (models, textures, icons) not carried`] : [] }
}

// <input> [-o <output>], in either order
export function parseArgs (args) {
  const inputs = []
  let out, ok = true
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-o') {
      out = args[++i]
      if (!out) ok = false
    } else inputs.push(args[i])
  }
  return { inputs, out, ok: ok && inputs.length === 1 }
}

export const notesPath = outPath => outPath.replace(/\.ofp\.json$|\.json$|\.sh3d$/, '') + '.notes.txt'

export function convertFile (inPath, outPath) {
  const { xml, notes: readNotes } = readHomeXml(inPath)
  const result = convert(xml)
  const notes = [...readNotes, ...result.notes]
  writeFileSync(outPath, JSON.stringify(result.ofp, null, 1) + '\n')
  writeFileSync(notesPath(outPath), `${basename(inPath)}\n${notes.map(n => n + '\n').join('')}`)
  return { ofp: result.ofp, notes }
}

function main (argv) {
  const { inputs, out, ok } = parseArgs(argv.slice(2))
  if (!ok) {
    console.error('usage: sh3d-to-ofp.mjs <in.sh3d | Home.xml> [-o out.ofp.json]')
    return 2
  }
  const inPath = inputs[0]
  const outPath = out ?? inPath.replace(/\.(sh3d|xml)$/i, '') + '.ofp.json'
  let result
  try {
    result = convertFile(inPath, outPath)
  } catch (e) {
    console.error(`cannot convert ${inPath}: ${e.message}`)
    return 2
  }
  const c = counts(result.ofp)
  console.log(`${basename(inPath)}: ${Object.entries(c).map(([k, v]) => `${k} ${v}`).join(', ')}, notes ${result.notes.length}`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv)
