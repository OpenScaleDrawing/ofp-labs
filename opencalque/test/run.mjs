// Runs every case in test/cases and prints PASS, FAIL, SKIPPED or DID NOT RUN
// for each.
//
// Exit codes: 0 every case passed or was skipped; 1 a case failed; 2 a case did
// not run, or fewer cases ran or were skipped than EXPECTED (a case file that
// stopped loading, or lost its cases, must not read as a pass). With no cases
// run at all it exits 2. Only the cases of a drawing kept out of this
// repository skip, each saying why (test/lib.mjs, drawnSample).
//
// Cases that need the OFP spec checkout read it from OFP_SPEC (README).

import { readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { DidNotRun, Skipped } from './lib.mjs'

// Raise this when cases are added.
const EXPECTED = 122

const dir = fileURLToPath(new URL('./cases/', import.meta.url))
const only = process.argv[2]
let passed = 0
let failed = 0
let notRun = 0
let skipped = 0

for (const file of readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort()) {
  let cases
  try {
    cases = (await import(pathToFileURL(join(dir, file)).href)).default
  } catch (e) {
    console.log(`DID NOT RUN  ${file}: ${e.message}`)
    notRun++
    continue
  }
  if (!Array.isArray(cases)) {
    console.log(`DID NOT RUN  ${file}: its default export is not a list of cases`)
    notRun++
    continue
  }
  for (const { name, run } of cases) {
    const label = `${file.replace(/\.mjs$/, '')}: ${name}`
    if (only && !label.includes(only)) continue
    try {
      await run()
      console.log(`PASS  ${label}`)
      passed++
    } catch (e) {
      if (e instanceof Skipped) {
        console.log(`SKIPPED  ${label}: ${e.message}`)
        skipped++
      } else if (e instanceof DidNotRun) {
        console.log(`DID NOT RUN  ${label}: ${e.message}`)
        notRun++
      } else {
        console.log(`FAIL  ${label}\n      ${String(e.message).split('\n').join('\n      ')}`)
        failed++
      }
    }
  }
}

const ran = passed + failed
console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped, ${notRun} did not run (${ran} ran, ${EXPECTED} expected)`)
if (notRun > 0 || ran === 0 || (!only && ran + skipped < EXPECTED)) process.exit(2)
process.exit(failed > 0 ? 1 : 0)
