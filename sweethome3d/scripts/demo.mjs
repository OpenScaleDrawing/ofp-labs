// Regenerates the public demo output in demo/from-ofp/ from OFP's own
// examples 01-03 (04, drawing only, is a test fixture, not a demo):
//
//   1. each example in $OFP_SPEC_DIR/examples (which must equal the copies in
//      test/fixtures/ofp/) -> <example>.sh3d, with <example>.notes.txt;
//   2. each example drawn to <example>.svg, and the OFP read back from the
//      .sh3d validated and drawn to <example>.from-sh3d.svg, which shows what
//      survives the trip (the renderer's report goes into the notes);
//   3. the consistency check over the fixtures;
//   4. demo/manifest.json: input hashes, the commits of the OFP checkout and
//      of the renderer, the Node version, the ajv used, and per output
//      whether it validated and whether it has been opened in the app.
//
// Needs OFP_SPEC_DIR (an OpenFloorPlan checkout) and OFP_RENDERER (the
// svg-renderer's dist/cli/main.js). --no-render leaves the committed SVGs as
// they are and does not need OFP_RENDERER.
//
// Exit: 0 everything written and checked; 1 a step failed; 2 did not run
// (a variable missing, inputs missing or different from the fixtures).

import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { convertFile as ofpToSh3d } from '../bin/ofp-to-sh3d.mjs'
import { convertFile as sh3dToOfp } from '../bin/sh3d-to-ofp.mjs'
import { loadChecks, checkFiles, DidNotRun } from './validate.mjs'
import { run as consistency } from './consistency.mjs'

// Demo files Diarmid has opened in Sweet Home 3D, by the SHA-256 of the bytes
// he opened (README, "Opened in Sweet Home 3D"). A file regenerated with other
// bytes no longer counts as opened.
const OPENED_IN_APP = {
  '01-single-room': 'e68e66ed8e7c4a1df4644acdecd50da746b1d3c868fde824d04ee866bd960c9a', // at f3f5e8d, 2026-12-18
  '02-open-plan-flat': '47b2d2790c04c585f1edc8f8151e178eb36a37d35ceec7c58f9696ee348e750a', // at f3f5e8d, 2026-12-18
  '03-two-level-house': 'b4356c641be8766610d41f2444531af9200933dfdbe75a377692af398e81ff09' // at cb251cb, 2026-12-18
}

const DEMO = /^0[1-3]-/
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'demo', 'from-ofp')
const SCRATCH = join(ROOT, 'local', 'demo')
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const lf = text => text.replace(/\r\n/g, '\n')

function commitOf (dir) {
  const r = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : 'unknown (not a git checkout)'
}

function render (renderer, input, output) {
  const r = spawnSync(process.execPath, [renderer, input, '-o', output], { encoding: 'utf8' })
  return { status: r.status, report: (r.stderr || '').split(/\r?\n/).filter(Boolean).map(l => l.replace(/^ofp-render: /, '')) }
}

async function main (args) {
  const noRender = args.includes('--no-render')
  const specDir = process.env.OFP_SPEC_DIR, renderer = process.env.OFP_RENDERER
  const missing = [!specDir && 'OFP_SPEC_DIR', !noRender && !renderer && 'OFP_RENDERER'].filter(Boolean)
  if (missing.length) throw new DidNotRun(`${missing.join(' and ')} not set${noRender ? '' : ' (or pass --no-render to keep the committed SVGs)'}`)
  if (!noRender && !existsSync(renderer)) throw new DidNotRun(`OFP_RENDERER does not exist: ${renderer}`)
  const checks = await loadChecks(specDir)

  const exDir = join(specDir, 'examples')
  const copies = existsSync(exDir) ? readdirSync(exDir).filter(n => /^0[1-4]-.*\.json$/.test(n)).sort() : []
  if (copies.length !== 4) throw new DidNotRun(`expected examples 01-04 in ${exDir}, found ${copies.length}`)
  // 04 has only drawing elements, so Sweet Home 3D shows nothing of it in
  // 3D: it stays a test fixture and is not part of the demo
  const names = copies.filter(n => DEMO.test(n))
  for (const n of copies) {
    const fixture = join(ROOT, 'test', 'fixtures', 'ofp', n)
    if (!existsSync(fixture) || !isDeepStrictEqual(JSON.parse(readFileSync(join(exDir, n), 'utf8')), JSON.parse(readFileSync(fixture, 'utf8')))) {
      throw new DidNotRun(`${n} in OFP_SPEC_DIR differs from test/fixtures/ofp/${n}: update the copy (and the demo) together`)
    }
  }

  mkdirSync(OUT, { recursive: true })
  mkdirSync(SCRATCH, { recursive: true })
  const failures = [], outputs = []
  for (const n of names) {
    const base = n.replace(/\.json$/, '')
    const input = join(exDir, n), sh3d = join(OUT, `${base}.sh3d`), back = join(SCRATCH, `${base}.from-sh3d.ofp.json`)
    const notesFile = join(OUT, `${base}.notes.txt`)
    const oldNotes = existsSync(notesFile) ? lf(readFileSync(notesFile, 'utf8')) : ''
    ofpToSh3d(input, sh3d)
    sh3dToOfp(sh3d, back)
    const [result] = checkFiles(checks, [back])
    if (result.problems.length) failures.push(`${base}: the OFP read back from the .sh3d is not valid: ${result.problems.join('; ')}`)
    const notes = [lf(readFileSync(notesFile, 'utf8')).trimEnd()]
    notes.push('', `read back from ${base}.sh3d: ${result.problems.length ? 'NOT valid OFP' : 'valid OFP'}`)
    if (!noRender) {
      for (const [from, svg, label] of [[input, `${base}.svg`, 'the example'], [back, `${base}.from-sh3d.svg`, 'the OFP read back from the .sh3d']]) {
        const r = render(renderer, from, join(OUT, svg))
        if (r.status !== 0) failures.push(`${base}: the renderer exited ${r.status} drawing ${label}`)
        notes.push('', `renderer, drawing ${label} (${svg}):`, ...(r.report.length ? r.report.map(l => `  ${l}`) : ['  nothing to report']))
      }
      writeFileSync(notesFile, notes.join('\n') + '\n')
    } else {
      // keep the renderer's report from the run that drew the committed SVGs
      const at = oldNotes.indexOf('\nrenderer, drawing ')
      writeFileSync(notesFile, notes.join('\n') + '\n' + (at >= 0 ? oldNotes.slice(at) : ''))
    }
    outputs.push({
      example: base,
      sh3d: `from-ofp/${base}.sh3d`, sh3dSha256: sha256(readFileSync(sh3d)),
      svg: `from-ofp/${base}.svg`, fromSh3dSvg: `from-ofp/${base}.from-sh3d.svg`,
      readBackValidated: result.problems.length === 0,
      openedInApp: OPENED_IN_APP[base] === sha256(readFileSync(sh3d))
    })
  }

  const agreement = consistency({ ofp: [join(ROOT, 'test/fixtures/ofp')], sh3d: [join(ROOT, 'test/fixtures/sh3d')] })
  const differing = agreement.filter(r => r.diffs.length)
  if (differing.length) failures.push(`consistency: ${differing.length} of ${agreement.length} differ (node scripts/consistency.mjs for details)`)

  const ajvLocation = checks.ajv.location.startsWith(resolve(specDir).replace(/\\/g, '/'))
    ? 'OFP_SPEC_DIR/' + relative(resolve(specDir), checks.ajv.location).replace(/\\/g, '/')
    : 'outside OFP_SPEC_DIR'
  const manifest = {
    note: 'Written by npm run demo. Sweet Home 3D files made from the OpenFloorPlan examples (CC BY 4.0, see NOTICE.md), and SVGs of them. Input hashes are of the files with LF line endings.',
    inputs: names.map(n => ({ file: `examples/${n}`, sha256: sha256(lf(readFileSync(join(exDir, n), 'utf8'))) })),
    openFloorPlanCommit: commitOf(specDir),
    rendererCommit: noRender ? 'unchanged (--no-render)' : commitOf(dirname(renderer)),
    node: process.version,
    ajv: { version: checks.ajv.version, location: ajvLocation },
    consistency: `${agreement.length - differing.length} of ${agreement.length} fixture pairs agree`,
    outputs
  }
  const manifestPath = join(ROOT, 'demo', 'manifest.json')
  if (noRender && existsSync(manifestPath)) manifest.rendererCommit = JSON.parse(readFileSync(manifestPath, 'utf8')).rendererCommit
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

  console.log(`${outputs.length} examples written to demo/from-ofp/${noRender ? ' (SVGs left as they are: --no-render)' : ', each drawn twice'}; ${manifest.consistency}`)
  for (const f of failures) console.log(`FAIL  ${f}`)
  return failures.length ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, e => {
    console.error(e instanceof DidNotRun ? `DID NOT RUN: ${e.message}` : e)
    process.exitCode = e instanceof DidNotRun ? 2 : 1
  })
}
