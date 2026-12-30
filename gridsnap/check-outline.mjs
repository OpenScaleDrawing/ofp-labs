// Checks room outlines found from walls against OFP's examples.
//
//   node gridsnap/check-outline.mjs [--spec <OpenFloorPlan checkout>]
//
// (i)   example 01 with its derived.polygon removed: every found vertex within
//       15 mm of the file's polygon, and every file vertex within 15 mm of the
//       found outline;
// (ii)  example 02: two separate areas, kitchen and living each within 2 % of
//       the file's derived.area;
// (iii) example 03: each room gets an outline containing its point, on its own
//       level;
// (iv)  example 02 without wall w3: both rooms open, no areas, two labels;
// (v)   example 03 with its open balustrade extended across the landing, still
//       open: the landing splits (open walls bound rooms, as OFP says).
// Exit 0 every check passed, 1 any failed, 2 could not run.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DidNotRun, parseArgs, specDir } from './deps.mjs'
import { roomOutline } from './src/room-outline.mjs'
import { toGridsnap } from './src/to-gridsnap.mjs'

const TOL = 0.015

function distToRing (p, ring) {
  let best = Infinity
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], b = ring[(k + 1) % ring.length]
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy
    const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy))
  }
  return best
}
const ringArea = r => { let s = 0; for (let k = 0; k < r.length; k++) { const a = r[k], b = r[(k + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1] } return Math.abs(s / 2) }
function inside (p, r) {
  let c = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j]
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}

function main (argv) {
  const { options, rest } = parseArgs(argv, ['spec'])
  if (rest.length) throw new DidNotRun(`unexpected arguments: ${rest.join(' ')}`)
  const dir = specDir(options)
  const load = name => { try { return JSON.parse(readFileSync(join(dir, 'examples', name), 'utf8')) } catch (e) { throw new DidNotRun(`${name}: ${e.message}`) } }
  const room = (doc, id) => { const r = doc.rooms?.find(x => x.id === id); if (!r) throw new DidNotRun(`no room ${id}`); return r }
  const results = []
  const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`) }

  // (i)
  {
    const doc = load('01-single-room.json')
    const r = doc.rooms?.[0]
    const given = r?.derived?.polygon?.outer
    if (!given) throw new DidNotRun('example 01 has no derived.polygon to compare with')
    const bare = structuredClone(doc); delete bare.rooms[0].derived
    const o = roomOutline(bare, bare.rooms[0])
    if (o.open) check('(i) example 01', false, 'outline not found (open)')
    else {
      const out = Math.max(...o.polygon.map(p => distToRing(p, given)))
      const back = Math.max(...given.map(p => distToRing(p, o.polygon)))
      check('(i) example 01', out <= TOL && back <= TOL, `${o.polygon.length} vertices (file ${given.length}); farthest found vertex ${(out * 1000).toFixed(1)} mm from the file's outline, farthest file vertex ${(back * 1000).toFixed(1)} mm from the found one`)
    }
  }
  // (ii)
  {
    const doc = load('02-open-plan-flat.json')
    const gs = toGridsnap(doc).out
    const areas = gs.floors.flatMap(f => f.areas)
    check('(ii) example 02 areas', areas.length === 2, `${areas.length} areas written`)
    for (const id of ['room-kitchen', 'room-living']) {
      const r = room(doc, id), o = roomOutline(doc, r)
      if (o.open) { check(`(ii) ${id}`, false, 'open'); continue }
      const a = ringArea(o.polygon), want = r.derived?.area
      if (typeof want !== 'number') throw new DidNotRun(`${id} has no derived.area`)
      const err = Math.abs(a - want) / want
      check(`(ii) ${id}`, err <= 0.02, `${a.toFixed(3)} m², file ${want} m² (${(err * 100).toFixed(2)} %)`)
    }
  }
  // (iii)
  {
    const doc = load('03-two-level-house.json')
    const gs = toGridsnap(doc).out
    for (const r of doc.rooms) {
      const o = roomOutline(doc, r)
      const fi = doc.levels.findIndex(l => l.id === r.level)
      const written = gs.floors[fi]?.areas.find(a => a.name === r.name)
      const ok = !o.open && inside(r.point, o.polygon) && !!written
      check(`(iii) ${r.id}`, ok, o.open ? 'open' : `outline of ${o.polygon.length} vertices, ${ringArea(o.polygon).toFixed(2)} m², ${inside(r.point, o.polygon) ? 'contains' : 'does not contain'} its point; ${written ? `written on floor ${fi} (${doc.levels[fi].id})` : 'not written on its floor'}`)
    }
  }
  // (iv)
  {
    const doc = load('02-open-plan-flat.json')
    doc.walls = doc.walls.filter(w => w.id !== 'w3')
    for (const w of doc.walls) w.connections = (w.connections ?? []).filter(c => c.to !== 'w3')
    for (const s of doc.separators ?? []) s.connections = (s.connections ?? []).filter(c => c.to !== 'w3')
    const open = doc.rooms.map(r => roomOutline(doc, r).open)
    const gs = toGridsnap(doc).out
    const areas = gs.floors.flatMap(f => f.areas), labels = gs.floors.flatMap(f => f.labels)
    const names = doc.rooms.map(r => r.name)
    const named = names.every(n => labels.some(l => l.text === n))
    check('(iv) example 02 without w3', open.every(Boolean) && areas.length === 0 && named,
      `open ${open.join(', ')}; ${areas.length} areas; labels for ${names.join(', ')}: ${named ? 'present' : 'missing'}`)
  }
  // (v)
  {
    const doc = load('03-two-level-house.json')
    const r = room(doc, 'f-landing')
    const before = roomOutline(doc, r)
    const b = doc.walls.find(w => w.id === 'f-balustrade')
    if (!b) throw new DidNotRun('example 03 has no f-balustrade')
    if (b.construction !== 'open') throw new DidNotRun('example 03 f-balustrade is not open')
    b.start = [b.start[0], 0]; b.end = [b.end[0], 4]
    const after = roomOutline(doc, r)
    const stairside = [b.start[0] / 2, 2]
    const ok = !before.open && !after.open && inside(stairside, before.polygon) && !inside(stairside, after.polygon) && ringArea(after.polygon) < ringArea(before.polygon) - 1
    check('(v) example 03 open balustrade across the landing', ok,
      before.open || after.open ? `open: before ${before.open}, after ${after.open}` : `landing ${ringArea(before.polygon).toFixed(2)} m² with the balustrade free-standing, ${ringArea(after.polygon).toFixed(2)} m² with it spanning; stair side ${inside(stairside, after.polygon) ? 'still inside' : 'cut off'}`)
  }
  const failed = results.filter(x => !x).length
  console.log(`${results.length} checks, ${failed} failed`)
  return failed ? 1 : 0
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (e) {
  console.log(`DID NOT RUN  ${e instanceof DidNotRun ? e.message : e.stack}`)
  process.exitCode = 2
}
