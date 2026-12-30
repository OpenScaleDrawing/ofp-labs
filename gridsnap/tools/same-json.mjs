// Compares JSON after parsing, so line endings and key order do not matter.
//
//   node tools/same-json.mjs [--ignore a.b,c] <a> <b>
//
// <a> and <b> are two files, or two folders: every *.json under either is
// paired by its relative path, and a file present on one side only is a
// difference. --ignore drops dotted paths (from the document root) before
// comparing. Prints one line per pair. Exit 0 every pair equal, 1 any
// difference, 2 could not run (unreadable or unparseable input, no pairs).

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

class DidNotRun extends Error {}

function jsonFiles (dir) {
  const out = []
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.json')) out.push(relative(dir, p).split('\\').join('/'))
    }
  }
  walk(dir)
  return out.sort()
}

function load (path, ignore) {
  let doc
  try { doc = JSON.parse(readFileSync(path, 'utf8')) } catch (e) { throw new DidNotRun(`${path}: ${e.message}`) }
  for (const dotted of ignore) {
    const keys = dotted.split('.')
    let o = doc
    for (const k of keys.slice(0, -1)) o = o?.[k]
    if (o && typeof o === 'object') delete o[keys.at(-1)]
  }
  return doc
}

// The first path at which a and b differ, or null.
export function firstDifference (a, b, at = '') {
  if (a === b) return null
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return at || '(root)'
  if (Array.isArray(a) !== Array.isArray(b)) return at || '(root)'
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${at}.length`
    for (let i = 0; i < a.length; i++) { const d = firstDifference(a[i], b[i], `${at}[${i}]`); if (d) return d }
    return null
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    if (!(k in a) || !(k in b)) return `${at}.${k}`
    const d = firstDifference(a[k], b[k], `${at}.${k}`); if (d) return d
  }
  return null
}

function main (argv) {
  let ignore = []
  const args = [...argv]
  const i = args.indexOf('--ignore')
  if (i >= 0) { ignore = (args[i + 1] ?? '').split(',').filter(Boolean); args.splice(i, 2) }
  if (args.length !== 2) throw new DidNotRun('usage: same-json.mjs [--ignore a.b,c] <a> <b>')
  const [a, b] = args
  let pairs
  let isDir
  try { isDir = [statSync(a).isDirectory(), statSync(b).isDirectory()] } catch (e) { throw new DidNotRun(e.message) }
  if (isDir[0] !== isDir[1]) throw new DidNotRun('compare two files or two folders')
  let different = 0
  if (isDir[0]) {
    const fa = jsonFiles(a), fb = jsonFiles(b)
    for (const f of fa) if (!fb.includes(f)) { console.log(`ONLY-IN-A  ${f}`); different++ }
    for (const f of fb) if (!fa.includes(f)) { console.log(`ONLY-IN-B  ${f}`); different++ }
    pairs = fa.filter(f => fb.includes(f)).map(f => [f, join(a, f), join(b, f)])
  } else pairs = [[a, a, b]]
  if (pairs.length === 0) throw new DidNotRun('no pairs to compare')
  for (const [name, pa, pb] of pairs) {
    const d = firstDifference(load(pa, ignore), load(pb, ignore))
    if (d) { different++; console.log(`DIFFERENT  ${name} at ${d}`) } else console.log(`SAME       ${name}`)
  }
  console.log(`${pairs.length} pairs, ${different} differences`)
  return different ? 1 : 0
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (e) {
  console.log(`DID NOT RUN  ${e instanceof DidNotRun ? e.message : e.stack}`)
  process.exitCode = 2
}
