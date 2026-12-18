// Converts Sweet Home 3D's nine demo homes, locally. The homes are not in
// this repository and nothing made from them is: everything is written to
// local/demo-homes/, which git ignores.
//
// For each home (a bare Home.xml in SH3D_SAMPLES_DIR): OFP and notes,
// validation with OpenFloorPlan's checks, an SVG if OFP_RENDERER is set, and
// the SH3D -> OFP -> SH3D -> OFP consistency check.
//
// Exit: 0 all nine found, converted, valid and consistent; 1 any of that
// failed; 2 OFP_SPEC_DIR missing or unusable; 3 SKIPPED: SH3D_SAMPLES_DIR not
// set, missing, or holding fewer than nine homes.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { convertFile } from '../bin/sh3d-to-ofp.mjs'
import { counts } from '../src/sh3d-to-ofp.mjs'
import { loadChecks, checkFiles, DidNotRun } from './validate.mjs'
import { checkSh3d } from './consistency.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'local', 'demo-homes')
const HOMES = 9

class Skipped extends Error {}

async function main () {
  const dir = process.env.SH3D_SAMPLES_DIR
  if (!dir) throw new Skipped('SH3D_SAMPLES_DIR not set')
  if (!existsSync(dir)) throw new Skipped(`demo homes not found at ${dir}`)
  const homes = readdirSync(dir).filter(n => n.endsWith('.xml')).sort()
  if (homes.length < HOMES) throw new Skipped(`demo homes not found at ${dir} (${homes.length} of ${HOMES})`)
  const checks = await loadChecks()
  const renderer = process.env.OFP_RENDERER
  mkdirSync(OUT, { recursive: true })

  let failed = 0
  for (const name of homes) {
    const input = join(dir, name), out = join(OUT, name.replace(/\.xml$/, '.ofp.json'))
    const problems = []
    let line
    try {
      const { ofp, notes } = convertFile(input, out)
      line = `${name}: ${Object.entries(counts(ofp)).map(([k, v]) => `${k} ${v}`).join(', ')}, notes ${notes.length}`
      const [v] = checkFiles(checks, [out])
      problems.push(...v.problems.map(p => `invalid: ${p}`))
      const c = checkSh3d(input)
      problems.push(...c.diffs.map(d => `inconsistent: ${d}`))
      if (renderer) {
        const r = spawnSync(process.execPath, [renderer, out, '-o', out.replace(/\.ofp\.json$/, '.svg')], { encoding: 'utf8' })
        if (r.status !== 0) problems.push(`renderer exited ${r.status}: ${(r.stderr || '').trim().split('\n')[0]}`)
      }
    } catch (e) {
      if (e instanceof DidNotRun) throw e
      problems.push(`not converted: ${e.message}`)
    }
    if (problems.length) failed++
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${line ?? name}`)
    for (const p of problems.slice(0, 10)) console.log(`      ${p}`)
  }
  console.log(`${homes.length - failed} of ${homes.length} homes converted, valid and consistent${renderer ? ', and drawn' : ' (OFP_RENDERER not set: not drawn)'}; output in ${join('local', 'demo-homes')}`)
  return failed ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code }, e => {
    if (e instanceof Skipped) {
      console.log(`SKIPPED: ${e.message}`)
      process.exitCode = 3
    } else {
      console.error(e instanceof DidNotRun ? `DID NOT RUN: ${e.message}` : e)
      process.exitCode = e instanceof DidNotRun ? 2 : 1
    }
  })
}
