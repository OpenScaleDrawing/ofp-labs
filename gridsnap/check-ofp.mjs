// Runs OpenFloorPlan's own checks on OFP files: the schema, identity and
// references, and rings. Warnings are printed and never fail a file.
//
//   node gridsnap/check-ofp.mjs [--spec <OpenFloorPlan checkout>] <file>...
//
// Exit 0 every file checked and passed, 1 any check failed, 2 the checks could
// not run (spec checkout unset or not at its pin, no files, a file unreadable).

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { DidNotRun, loadChecks, parseArgs, specDir } from './deps.mjs'

// The problems OFP's checks find in one parsed document, and its warnings.
export function checkDoc (checks, doc) {
  const problems = []
  if (!checks.validate(doc)) {
    for (const e of checks.validate.errors) problems.push(`schema ${e.instancePath || '/'} ${e.message}`)
  }
  for (const i of checks.referenceIssues(doc)) problems.push(`${i.issue}: ${i.detail}`)
  for (const i of checks.ringIssues(doc)) problems.push(`${i.issue}: ${i.detail}`)
  return { problems, warnings: checks.warnings(doc) }
}

async function main (argv) {
  const { options, rest: files } = parseArgs(argv, ['spec'])
  const checks = await loadChecks(specDir(options))
  if (!files.length) throw new DidNotRun('no files given')
  let failed = 0
  for (const f of files) {
    let doc
    try { doc = JSON.parse(readFileSync(f, 'utf8')) } catch (e) { throw new DidNotRun(`${f}: ${e.message}`) }
    const { problems, warnings } = checkDoc(checks, doc)
    if (problems.length) { failed++; console.log(`FAIL  ${f}`); for (const p of problems) console.log(`  ${p}`) } else console.log(`PASS  ${f}`)
    for (const w of warnings) console.log(`  WARN ${w}`)
  }
  console.log(`${files.length} checked, ${failed} failed`)
  return failed ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (e) {
    console.log(`DID NOT RUN  ${e instanceof DidNotRun ? e.message : e.stack}`)
    process.exitCode = 2
  }
}
