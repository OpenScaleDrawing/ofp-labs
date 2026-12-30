// Structural check of Gridsnap files this converter writes, against the shape
// of a version-14 file saved by the editor. It proves the file is well formed,
// not that Gridsnap opens it as intended.
//
//   node gridsnap/check-gridsnap.mjs <file>...
//
// Exit 0 every file checked and passed, 1 any check failed, 2 could not run
// (no files, a file unreadable or not JSON).

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { DidNotRun } from './deps.mjs'

// The lists every floor of a version-14 file carries, even when empty. Kept
// apart from the writer's own list, so that a list the writer drops is caught.
const V14_FLOOR_LISTS = ['walls', 'doors', 'windows', 'dimensions', 'labels', 'areas', 'furniture', 'stairs',
  'terraces', 'roofs', 'ceilings', 'slabZones', 'slabs', 'floorOpenings', 'guardings', 'surfaces', 'fences', 'pools',
  'sketches', 'patterns', 'planningSpaces', 'planningEnvelopes', 'planningBoundaries']

export function checkGridsnapDoc (doc) {
  const problems = []
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['not a JSON object']
  // Below 30 Gridsnap raises the height of everything with legs on opening the file.
  if (doc.version !== 30) problems.push(`version is ${JSON.stringify(doc.version)}, not 30`)
  if (!Array.isArray(doc.floors) || doc.floors.length === 0) return [...problems, 'no floors']

  // Every number anywhere must be finite (JSON cannot hold NaN, but a writer can
  // produce null from one).
  const walk = (v, at) => {
    if (typeof v === 'number' && !Number.isFinite(v)) problems.push(`${at}: not a finite number`)
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${at}.${k}`)
  }
  walk(doc, '')

  const ids = new Set()
  doc.floors.forEach((f, fi) => {
    const at = `floors[${fi}]`
    for (const k of V14_FLOOR_LISTS) if (!Array.isArray(f[k])) problems.push(`${at}: no ${k} list`)
    for (const k of ['level', 'defaultWallHeight', 'slabThickness']) if (typeof f[k] !== 'number') problems.push(`${at}: ${k} missing`)
    for (const k of V14_FLOOR_LISTS) {
      for (const el of Array.isArray(f[k]) ? f[k] : []) {
        if (!Number.isInteger(el?.id)) { problems.push(`${at}.${k}: element without an integer id`); continue }
        if (ids.has(el.id)) problems.push(`${at}.${k}: id ${el.id} used more than once`)
        ids.add(el.id)
      }
    }
    const walls = new Set((f.walls ?? []).map(w => w.id))
    for (const w of f.walls ?? []) {
      for (const k of ['x1', 'y1', 'x2', 'y2', 'thickness']) if (typeof w[k] !== 'number') problems.push(`${at} wall ${w.id}: ${k} missing`)
      if (w.x1 === w.x2 && w.y1 === w.y2) problems.push(`${at} wall ${w.id}: zero length`)
    }
    for (const k of ['doors', 'windows']) {
      for (const o of f[k] ?? []) {
        if (!walls.has(o.wallId)) problems.push(`${at} ${k} ${o.id}: wallId ${o.wallId} is not a wall on this floor`)
        if (!(typeof o.t === 'number' && o.t >= 0 && o.t <= 1)) problems.push(`${at} ${k} ${o.id}: t ${o.t} not in [0, 1]`)
        if (!(o.width > 0)) problems.push(`${at} ${k} ${o.id}: width missing`)
      }
    }
    for (const a of f.areas ?? []) {
      if (!Array.isArray(a.points) || a.points.length < 3) problems.push(`${at} area ${a.id}: fewer than 3 points`)
      else if (!a.points.every(p => typeof p?.x === 'number' && typeof p?.y === 'number')) problems.push(`${at} area ${a.id}: a point without x, y`)
    }
  })
  return problems
}

function main (files) {
  if (!files.length) throw new DidNotRun('no files given')
  let failed = 0
  for (const f of files) {
    let doc
    try { doc = JSON.parse(readFileSync(f, 'utf8')) } catch (e) { throw new DidNotRun(`${f}: ${e.message}`) }
    const problems = checkGridsnapDoc(doc)
    if (problems.length) { failed++; console.log(`FAIL  ${f}`); for (const p of problems) console.log(`  ${p}`) } else console.log(`PASS  ${f}`)
  }
  console.log(`${files.length} checked, ${failed} failed`)
  return failed ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (e) {
    console.log(`DID NOT RUN  ${e instanceof DidNotRun ? e.message : e.stack}`)
    process.exitCode = 2
  }
}
