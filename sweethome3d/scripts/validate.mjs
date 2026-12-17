// Checks OFP files with OpenFloorPlan's own checks: the JSON Schema, identity
// and reference problems, and ring problems. The checks are imported from an
// OpenFloorPlan checkout named by OFP_SPEC_DIR; nothing is installed here.
//
// Usage: node scripts/validate.mjs <file or folder>...
//   A folder contributes its *.json files (not recursively).
// Exit: 0 every check ran and passed; 1 a check failed; 2 the checks did not
// run (OFP_SPEC_DIR not set or unusable, no files, a file that is not JSON).

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

export class DidNotRun extends Error {}

// Loads the checks from the OpenFloorPlan checkout, and says where the ajv
// they use came from: the checkout has no lockfile of ours, so record it.
export async function loadChecks (specDir = process.env.OFP_SPEC_DIR) {
  if (!specDir) throw new DidNotRun('OFP_SPEC_DIR not set (an OpenFloorPlan checkout)')
  const checksPath = resolve(specDir, 'scripts', 'checks.mjs')
  if (!existsSync(checksPath)) throw new DidNotRun(`no scripts/checks.mjs under OFP_SPEC_DIR (${specDir})`)
  let mod
  try {
    mod = await import(pathToFileURL(checksPath).href)
  } catch (e) {
    throw new DidNotRun(`cannot load ${checksPath}: ${e.message}`)
  }
  let compiled
  try {
    compiled = mod.compileSchema()
  } catch (e) {
    throw new DidNotRun(`schema does not compile: ${e.message}`)
  }
  return { ...mod, validate: compiled.validate, ajv: ajvInfo(checksPath) }
}

function ajvInfo (fromFile) {
  try {
    const main = createRequire(fromFile).resolve('ajv')
    let dir = dirname(main)
    while (!existsSync(join(dir, 'package.json')) || JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name !== 'ajv') {
      const up = dirname(dir)
      if (up === dir) return { location: dirname(main), version: 'unknown' }
      dir = up
    }
    return { location: dir.replace(/\\/g, '/'), version: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version }
  } catch (e) {
    return { location: 'unresolved', version: 'unknown' }
  }
}

export function expandFiles (paths) {
  const files = []
  for (const p of paths) {
    let st
    try { st = statSync(p) } catch (e) { throw new DidNotRun(`cannot read ${p}: ${e.message}`) }
    if (st.isDirectory()) {
      for (const n of readdirSync(p).sort()) if (n.endsWith('.json')) files.push(join(p, n))
    } else files.push(p)
  }
  return files
}

// Checks one parsed document. Returns a list of problems; empty means valid.
export function checkDocument (checks, doc) {
  const problems = []
  if (!checks.validate(doc)) {
    for (const e of checks.validate.errors.slice(0, 20)) problems.push(`schema: ${e.instancePath || '/'} ${e.message}`)
  }
  for (const i of checks.referenceIssues(doc)) problems.push(`reference: ${i.issue}: ${i.detail}`)
  for (const i of checks.ringIssues(doc)) problems.push(`ring: ${i.issue}: ${i.detail}`)
  return problems
}

export function checkFiles (checks, files) {
  if (!files.length) throw new DidNotRun('no files to check')
  const results = []
  for (const file of files) {
    let doc
    try {
      doc = JSON.parse(readFileSync(file, 'utf8'))
    } catch (e) {
      throw new DidNotRun(`${file}: not readable as JSON: ${e.message}`)
    }
    results.push({ file, problems: checkDocument(checks, doc) })
  }
  return results
}

async function main () {
  const checks = await loadChecks()
  console.log(`ajv ${checks.ajv.version} from ${checks.ajv.location}`)
  const results = checkFiles(checks, expandFiles(process.argv.slice(2)))
  let failed = 0
  for (const r of results) {
    if (r.problems.length) {
      failed++
      console.log(`FAIL  ${r.file}`)
      for (const p of r.problems) console.log(`      ${p}`)
    } else console.log(`PASS  ${r.file}`)
  }
  console.log(`${results.length - failed} passed, ${failed} failed`)
  return failed ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code }, e => {
    if (e instanceof DidNotRun) {
      console.error(`DID NOT RUN: ${e.message}`)
      process.exitCode = 2
    } else {
      console.error(e)
      process.exitCode = 2
    }
  })
}
