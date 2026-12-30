// Builds the outreach folder in one command: every Gridsnap sample converted to
// OFP and rendered, every OFP example converted to Gridsnap beside a rendering
// of the original, all of it checked, and a SUMMARY.md.
//
//   node gridsnap/outreach.mjs [--spec <dir>] [--renderer <dir>] [--samples <dir>] [--out <dir>]
//
// --spec / OFP_SPEC is the OpenFloorPlan checkout, --renderer / OFP_RENDERER
// the svg-renderer package folder, --samples / GRIDSNAP_SAMPLES the folder of
// Gridsnap files (every *.json under it, recursively, is an input). --out
// defaults to gridsnap/out; it is deleted and rebuilt, and must be empty, absent
// or an earlier output (holding SUMMARY.md).
//
// Exit 0 only when every input converted, every OFP output passed OFP's checks,
// every Gridsnap output passed check-gridsnap, every render exited 0 with a
// non-empty SVG, no Gridsnap key went unaccounted for, the round-trip counts
// held, and SUMMARY has a row per input. 1 for any failure, 2 if it could not
// run (dependencies, samples folder, an unreadable input, no inputs).

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkDoc } from './check-ofp.mjs'
import { checkGridsnapDoc } from './check-gridsnap.mjs'
import { DidNotRun, loadChecks, parseArgs, rendererCli, rendererDir, specDir } from './deps.mjs'
import { inventory } from './src/inventory.mjs'
import { isGridsnapDoc, unwrap } from './src/read-gridsnap.mjs'
import { toGridsnap } from './src/to-gridsnap.mjs'
import { toOfp } from './src/to-ofp.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

const RENDERER_LIMITS = [
  'The renderer used here draws every item (furniture, fittings) as a labelled rectangle, not as a plan symbol.',
  'It fills a room only when the room is styled; these files carry no style, so rooms are outlined, not filled.',
  'Neither is a loss in the OFP data: the item types, sizes and rooms are all in the .ofp.json files.'
]

function listFiles (dir, test) {
  const out = []
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (test(e.name)) out.push(relative(dir, p).split('\\').join('/'))
    }
  }
  walk(dir)
  return out.sort()
}

function prepareOut (out) {
  if (existsSync(out)) {
    if (!statSync(out).isDirectory()) throw new DidNotRun(`${out} is not a folder`)
    const entries = readdirSync(out)
    if (entries.length && !entries.includes('SUMMARY.md')) throw new DidNotRun(`${out} is not empty and holds no SUMMARY.md; not deleting it`)
    rmSync(out, { recursive: true, force: true })
  }
  mkdirSync(join(out, 'from-gridsnap'), { recursive: true })
  mkdirSync(join(out, 'from-ofp'), { recursive: true })
}

function render (cli, input, svg, out) {
  const r = spawnSync(process.execPath, [cli, input, '-o', svg], { encoding: 'utf8' })
  const notes = (r.stderr ?? '').split(/\r?\n/).filter(Boolean)
    .map(l => l.split(out).join('out').replace(/^ofp-render: /, ''))
  let size = 0
  try { size = statSync(svg).size } catch {}
  return { ok: r.status === 0 && size > 0, status: r.status, size, notes }
}

const counts = floors => floors.map(f => ({
  walls: f.walls?.length ?? 0, doors: f.doors?.length ?? 0, windows: f.windows?.length ?? 0,
  furniture: f.furniture?.length ?? 0, areas: f.areas?.length ?? 0
}))

const cell = s => String(s).replace(/\|/g, '\\|')

async function main (argv) {
  const { options, rest } = parseArgs(argv, ['spec', 'renderer', 'samples', 'out'])
  if (rest.length) throw new DidNotRun(`unexpected arguments: ${rest.join(' ')}`)
  const spec = specDir(options)
  const cli = rendererCli(rendererDir(options))
  const samplesOpt = options.samples ?? process.env.GRIDSNAP_SAMPLES
  if (!samplesOpt) throw new DidNotRun('set --samples or GRIDSNAP_SAMPLES')
  const samples = resolve(samplesOpt)
  if (!existsSync(samples) || !statSync(samples).isDirectory()) throw new DidNotRun(`samples folder ${samples} not found`)
  const checks = await loadChecks(spec)

  const inputs = listFiles(samples, n => n.endsWith('.json'))
  const bundles = listFiles(samples, n => n.endsWith('.gridsnap'))
  const examples = listFiles(join(spec, 'examples'), n => n.endsWith('.json'))
  if (inputs.length === 0) throw new DidNotRun(`no *.json files under ${samples}`)
  if (examples.length === 0) throw new DidNotRun('no OFP examples in the spec checkout')

  // Read every input before writing anything: an unreadable input means the run did not happen.
  const docs = inputs.map(rel => {
    try { return unwrap(JSON.parse(readFileSync(join(samples, rel), 'utf8'))) } catch (e) { throw new DidNotRun(`${rel}: ${e.message}`) }
  })

  const out = resolve(options.out ?? join(HERE, 'out'))
  prepareOut(out)

  const failures = []
  const rows = []
  const details = []
  const totals = { consumed: new Map(), carried: new Map(), empty: new Map(), leftOut: new Map(), neither: new Map() }
  const roundTrip = []

  // Output names keep the path below the samples folder, so drawn/x.json and x.json cannot collide.
  const names = inputs.map(rel => rel.replace(/\.json$/, '').split('/').join('--'))
  const seen = new Map(), collided = new Set()
  names.forEach((n, i) => {
    const key = n.toLowerCase() // case-insensitive file systems
    if (seen.has(key)) { collided.add(i); failures.push(`output name ${n} collides: ${inputs[seen.get(key)]} and ${inputs[i]}`) } else seen.set(key, i)
  })

  for (let i = 0; i < inputs.length; i++) {
    const rel = inputs[i], name = names[i], gs = docs[i]
    const row = { file: rel, direction: 'Gridsnap → OFP', check: '', render: '', report: [] }
    rows.push(row)
    if (collided.has(i)) { row.check = 'not converted (output name collides)'; continue }
    if (!isGridsnapDoc(gs)) { row.check = 'not converted'; failures.push(`${rel}: not a Gridsnap plan`); continue }
    let ofp
    try {
      ({ out: ofp, report: row.report } = toOfp(gs, { ringIssues: checks.ringIssues }))
    } catch (e) { row.check = 'conversion failed'; failures.push(`${rel}: conversion failed: ${e.message}`); continue }
    const ofpPath = join(out, 'from-gridsnap', `${name}.ofp.json`)
    writeFileSync(ofpPath, JSON.stringify(ofp, null, 2) + '\n')

    const { problems, warnings } = checkDoc(checks, ofp)
    row.check = problems.length ? `FAIL (${problems.length})` : 'pass'
    if (problems.length) failures.push(`${rel}: OFP checks failed: ${problems.join('; ')}`)
    row.warnings = warnings

    const t = inventory(gs, ofp)
    for (const [b, m] of Object.entries(t)) for (const [k, n] of m) totals[b].set(k, (totals[b].get(k) ?? 0) + n)

    const r = render(cli, ofpPath, join(out, 'from-gridsnap', `${name}.svg`), out)
    row.render = r.ok ? 'drawn' : `FAILED (exit ${r.status}, ${r.size} bytes)`
    row.notes = r.notes
    if (!r.ok) failures.push(`${rel}: render failed (exit ${r.status})`)

    // Round-trip count smoke test, not a content check.
    const back = toGridsnap(ofp).out
    const before = counts(gs.floors), after = counts(back.floors)
    const lost = (ofp.rooms ?? []).filter(x => !x.derived?.polygon).map(x => x.id)
    const diffs = []
    if (before.length !== after.length) diffs.push(`floors ${before.length} → ${after.length}`)
    before.forEach((c, fi) => {
      for (const k of ['walls', 'doors', 'windows', 'furniture', 'areas']) {
        if (c[k] !== after[fi]?.[k]) diffs.push(`floor ${fi} ${k} ${c[k]} → ${after[fi]?.[k]}`)
      }
    })
    roundTrip.push({ file: rel, diffs, lost })
    if (diffs.length) failures.push(`${rel}: round-trip counts changed: ${diffs.join(', ')}`)
  }

  for (const ex of examples) {
    const name = ex.replace(/\.json$/, '')
    const row = { file: `examples/${ex}`, direction: 'OFP → Gridsnap', check: '', render: '', report: [] }
    rows.push(row)
    const srcPath = join(spec, 'examples', ex)
    let ofp
    try { ofp = JSON.parse(readFileSync(srcPath, 'utf8')) } catch (e) { throw new DidNotRun(`${srcPath}: ${e.message}`) }
    let gs
    try {
      ({ out: gs, report: row.report } = toGridsnap(ofp))
    } catch (e) { row.check = 'conversion failed'; failures.push(`${ex}: conversion failed: ${e.message}`); continue }
    writeFileSync(join(out, 'from-ofp', `${name}.gridsnap.json`), JSON.stringify(gs, null, 2) + '\n')
    const problems = checkGridsnapDoc(gs)
    row.check = problems.length ? `FAIL (${problems.length})` : 'pass'
    if (problems.length) failures.push(`${ex}: Gridsnap check failed: ${problems.join('; ')}`)
    const r = render(cli, srcPath, join(out, 'from-ofp', `${name}.svg`), out)
    row.render = r.ok ? 'original drawn' : `FAILED (exit ${r.status}, ${r.size} bytes)`
    row.notes = r.notes.map(l => l.split(spec).join('spec'))
    if (!r.ok) failures.push(`${ex}: render of the original failed (exit ${r.status})`)
  }

  const neither = [...totals.neither.values()].reduce((a, b) => a + b, 0)
  if (neither) failures.push(`${neither} Gridsnap values neither consumed nor carried: ${[...totals.neither.keys()].join(', ')}`)
  // Count the file rows in the text actually written, not the rows array.
  const expected = inputs.length + examples.length
  let text = summary({ rows, totals, neither, roundTrip, bundles, failures })
  const written = text.split('\n').filter(l => /^\| .* \| (Gridsnap → OFP|OFP → Gridsnap) \|/.test(l)).length
  if (written !== expected) {
    failures.push(`SUMMARY has ${written} file rows for ${expected} inputs`)
    text = summary({ rows, totals, neither, roundTrip, bundles, failures })
  }
  writeFileSync(join(out, 'SUMMARY.md'), text)
  console.log(`${rows.length} files; ${failures.length} failures; wrote ${out}`)
  for (const f of failures) console.log(`FAIL  ${f}`)
  return failures.length ? 1 : 0
}

function summary ({ rows, totals, neither, roundTrip, bundles, failures }) {
  const L = []
  L.push('# Gridsnap ↔ OFP: outreach summary', '')
  L.push('Generated by `node gridsnap/outreach.mjs`. Proof of concept; nothing here has yet been checked by opening it in Gridsnap.', '')
  L.push('## Read this first: what the renderings do not show', '')
  for (const l of RENDERER_LIMITS) L.push(`- ${l}`)
  L.push('')
  L.push(`## Result: ${failures.length ? `${failures.length} failure(s)` : 'every check passed'}`, '')
  for (const f of failures) L.push(`- ${cell(f)}`)
  if (failures.length) L.push('')

  L.push('## Gridsnap → OFP: where every Gridsnap key went', '')
  L.push('Counted over all samples by reading the OFP output, per element kind and key.', '')
  L.push(`- Neither consumed nor carried: **${neither}**`)
  const sum = m => [...m.values()].reduce((a, b) => a + b, 0)
  L.push(`- Consumed (mapped to OFP): ${sum(totals.consumed)} values over ${totals.consumed.size} keys`)
  L.push(`- Empty lists or nulls (nothing to carry): ${sum(totals.empty)}`)
  L.push('')
  L.push('### Kept in `extensions.gridsnap` only, not drawn', '')
  L.push('Copied verbatim into the extension of the matching OFP element. An OFP reader keeps them but does not draw them.', '')
  L.push('| Key | Values |', '|---|---|')
  for (const [k, n] of [...totals.carried].sort()) L.push(`| \`${k}\` | ${n} |`)
  L.push('')
  L.push('### Left out, and reported per file', '')
  if (totals.leftOut.size === 0) L.push('None.')
  else { L.push('| Key | Values |', '|---|---|'); for (const [k, n] of [...totals.leftOut].sort()) L.push(`| \`${k}\` | ${n} |`) }
  L.push('')

  L.push('## Files', '')
  L.push('| File | Direction | Check | Render | Report |', '|---|---|---|---|---|')
  for (const r of rows) L.push(`| ${cell(r.file)} | ${r.direction} | ${r.check} | ${r.render} | ${r.report.length ? `${r.report.length} line(s), below` : r.check.startsWith('pass') ? 'nothing lost' : '—'} |`)
  L.push('')

  L.push('## Reports and render notes, per file', '')
  for (const r of rows) {
    if (!r.report.length && !r.notes?.length && !r.warnings?.length) continue
    L.push(`### ${r.file}`, '')
    for (const x of r.report) L.push(`- ${x}`)
    for (const x of r.warnings ?? []) L.push(`- OFP warning: ${x}`)
    for (const x of r.notes ?? []) L.push(`- render: ${x}`)
    L.push('')
  }

  L.push('## Round trip (Gridsnap → OFP → Gridsnap), counts only', '')
  L.push('Per floor: walls, doors, windows, furniture and areas. A smoke test, not a check of content.', '')
  for (const t of roundTrip) {
    L.push(`- ${t.file}: ${t.diffs.length ? `CHANGED: ${t.diffs.join(', ')}` : 'counts kept'}${t.lost.length ? `; rooms without derived.polygon: ${t.lost.join(', ')}` : ''}`)
  }
  L.push('')
  L.push('## Other files seen', '')
  L.push(bundles.length ? bundles.map(b => `- ${b}: a .gridsnap bundle (zip); not an input`).join('\n') : 'None.')
  L.push('')
  L.push('Example 04 (a shed base drawn with shapes) converts to Gridsnap with its labels and dimensions only; it is not worth showing.', '')
  return L.join('\n')
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (e) {
  console.log(`DID NOT RUN  ${e instanceof DidNotRun ? e.message : e.stack}`)
  process.exitCode = 2
}
