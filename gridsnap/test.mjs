// Regression tests for the converters and room outlines, on constructed inputs
// and OFP's examples.
//
//   node gridsnap/test.mjs [--spec <OpenFloorPlan checkout>] [--samples <Gridsnap files>]
//
// Some tests run over every Gridsnap file under --samples / GRIDSNAP_SAMPLES and
// need at least one file holding what they test; without one they did not run.
//
// Exit 0 every test passed, 1 any failed, 2 could not run.

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readGridsnap } from './read-file.mjs'
import { checkDoc } from './check-ofp.mjs'
import { DidNotRun, loadChecks, parseArgs, specDir } from './deps.mjs'
import { roomOutline } from './src/room-outline.mjs'
import { toGridsnap } from './src/to-gridsnap.mjs'
import { toOfp } from './src/to-ofp.mjs'
import { NEWEST_VERSION } from './src/read-gridsnap.mjs'
import { Refused, gridsnapToOfp, ofpToGridsnap, serialise } from './src/convert.mjs'

const results = []
function test (name, fn) {
  let detail
  try { detail = fn() } catch (e) { detail = `threw ${e.message}` ; results.push(false); console.log(`FAIL  ${name}: ${detail}`); return }
  const ok = detail === true || (Array.isArray(detail) && detail[0])
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${Array.isArray(detail) ? `: ${detail[1]}` : ''}`)
}

function inside (p, r) {
  let c = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j]
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}
const ringArea = r => { let s = 0; for (let k = 0; k < r.length; k++) { const a = r[k], b = r[(k + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1] } return Math.abs(s / 2) }

// Walls 100 mm thick, centred on their lines.
const wall = (id, start, end, connections = [], extra = {}) => ({ id, start, end, leftWidth: 0.05, rightWidth: 0.05, connections, ...extra })
const box = (w, h) => [
  wall('n1', [0, 0], [w, 0], [{ at: 'end', to: 'n2', toEnd: 'start' }]),
  wall('n2', [w, 0], [w, h], [{ at: 'end', to: 'n3', toEnd: 'start' }]),
  wall('n3', [w, h], [0, h], [{ at: 'end', to: 'n4', toEnd: 'start' }]),
  wall('n4', [0, h], [0, 0], [{ at: 'end', to: 'n1', toEnd: 'start' }])
]
const plan = (walls, rooms) => ({ openfloorplan: '0.0.1', walls, rooms })

async function main (argv) {
  const { options, rest } = parseArgs(argv, ['spec', 'samples'])
  if (rest.length) throw new DidNotRun(`unexpected arguments: ${rest.join(' ')}`)
  const dir = specDir(options)
  const checks = await loadChecks(dir)
  const example = name => { try { return JSON.parse(readFileSync(join(dir, 'examples', name), 'utf8')) } catch (e) { throw new DidNotRun(`${name}: ${e.message}`) } }

  test('a hosted item takes its rotation from derived.rotation (example 02 radiator)', () => {
    const doc = example('02-open-plan-flat.json')
    const it = doc.items.find(i => i.id === 'radiator-1')
    if (!it?.host || it.derived?.rotation === undefined) throw new DidNotRun('example 02 radiator is not hosted with a derived.rotation')
    const gs = toGridsnap(doc)
    const v = gs.out.floors[0].furniture.find(f => f.kind && Math.abs(f.x - Math.round(it.derived.position[0] * 1000)) < 1 && Math.abs(f.y + Math.round(it.derived.position[1] * 1000)) < 1)
    const want = (it.derived.rotation - 180) * Math.PI / 180
    const d = Math.abs(((v.rotation - want) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI)
    return [d < 1e-6, `rotation ${v.rotation}, wanted ${want.toFixed(6)} (OFP ${it.derived.rotation}°)`]
  })

  test('a T-join does not notch the room on the far side of the wall it meets', () => {
    const walls = [...box(6, 4),
      wall('mid', [3, 0], [3, 4], [{ at: 'start', to: 'n1' }, { at: 'end', to: 'n3' }]),
      wall('part', [6, 2], [3, 2], [{ at: 'start', to: 'n2' }, { at: 'end', to: 'mid' }])]
    const o = roomOutline(plan(walls, []), { id: 'r', point: [1.5, 2] })
    return [!o.open && o.polygon.length === 4 && Math.abs(ringArea(o.polygon) - 2.9 * 3.9) < 0.01, o.open ? 'open' : `${o.polygon.length} vertices, ${ringArea(o.polygon).toFixed(3)} m² (want 4, ${(2.9 * 3.9).toFixed(3)})`]
  })

  test('a corner standing inside a room leaves no stubs', () => {
    const walls = [...box(4, 4),
      wall('ca', [2.5, 4], [2.5, 2.5], [{ at: 'start', to: 'n3' }, { at: 'end', to: 'cb', toEnd: 'start' }]),
      wall('cb', [2.5, 2.5], [4, 2.5], [{ at: 'end', to: 'n2' }])]
    const o = roomOutline(plan(walls, []), { id: 'r', point: [1, 1] })
    const want = 3.9 * 3.9 - 1.5 * 1.5
    return [!o.open && o.polygon.length === 6 && Math.abs(ringArea(o.polygon) - want) < 0.01, o.open ? 'open' : `${o.polygon.length} vertices, ${ringArea(o.polygon).toFixed(3)} m² (want 6, ${want.toFixed(3)})`]
  })

  test('an open wall bounds a room (a balustrade spanning the landing splits it)', () => {
    const doc = example('03-two-level-house.json')
    const b = doc.walls.find(w => w.id === 'f-balustrade')
    if (b?.construction !== 'open') throw new DidNotRun('example 03 has no open f-balustrade')
    b.start = [b.start[0], 0]; b.end = [b.end[0], 4]
    const o = roomOutline(doc, doc.rooms.find(r => r.id === 'f-landing'))
    return [!o.open && !inside([0.45, 2], o.polygon), o.open ? 'open' : `${ringArea(o.polygon).toFixed(2)} m²; stair side ${inside([0.45, 2], o.polygon) ? 'inside' : 'cut off'}`]
  })

  test('a free-standing open wall inside a room is reported as a lost hole (example 03, balustrade alone)', () => {
    // Example 03's balustrade is joined to the wall by a short end piece; without
    // it the balustrade stands free inside the landing.
    const doc = example('03-two-level-house.json')
    doc.walls = doc.walls.filter(w => w.id !== 'f-balustrade-end')
    for (const w of doc.walls) w.connections = (w.connections ?? []).filter(c => c.to !== 'f-balustrade-end')
    const { report } = toGridsnap(doc)
    const line = report.find(l => l.startsWith('room f-landing'))
    return [/hole/.test(line ?? ''), line ?? 'no report line']
  })

  test('an L-shaped Gridsnap area without a label offset gets an OFP point inside it', () => {
    const pts = [[0, 0], [4000, 0], [4000, 1000], [1000, 1000], [1000, 4000], [0, 4000]].map(([x, y]) => ({ x, y }))
    const gs = { version: 14, projectName: 'L', floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, walls: [], doors: [], windows: [], areas: [{ id: 1, type: 'area', points: pts, name: 'L', auto: true }], furniture: [], labels: [], dimensions: [] }] }
    const { out } = toOfp(gs)
    const r = out.rooms[0]
    return [inside(r.point, r.derived.polygon.outer), `point ${JSON.stringify(r.point)}`]
  })

  test('a Gridsnap label offset survives the round trip even when its point was replaced', () => {
    const pts = [[0, 0], [4000, 0], [4000, 4000], [0, 4000]].map(([x, y]) => ({ x, y }))
    const gs = { version: 14, projectName: 'O', floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, walls: [], doors: [], windows: [], areas: [{ id: 1, type: 'area', points: pts, name: 'O', auto: true, labelOffset: { x: 9000, y: 0 } }], furniture: [], labels: [], dimensions: [] }] }
    const back = toGridsnap(toOfp(gs).out).out.floors[0].areas[0]
    return [back.labelOffset?.x === 9000 && back.labelOffset?.y === 0, `labelOffset ${JSON.stringify(back.labelOffset)}`]
  })

  test('substituted item kinds and lost window panes are reported (examples 01, 02)', () => {
    const r2 = toGridsnap(example('02-open-plan-flat.json')).report
    const g1 = toGridsnap(example('01-single-room.json'))
    const twoPane = example('01-single-room.json').openings.find(o => o.kind === 'window' && o.leaves === 2)
    const win = twoPane && g1.out.floors[0].windows.find(w => w.width === Math.round(twoPane.width * 1000))
    const kind = r2.some(l => /radiator-1: radiator written as a Gridsnap towel rail/.test(l))
    const rail = toGridsnap(example('02-open-plan-flat.json')).out.floors[0].furniture.find(f => f.width === 1000 && f.depth === 100)?.kind
    return [kind && rail === 'towel-rail' && (!twoPane || win?.division === 'v2'), `kind reported ${kind}; radiator kind ${rail}; two-pane window division ${win?.division}`]
  })

  test('a Gridsnap-made room with no outline is reported, not a crash', () => {
    const doc = plan(box(4, 4), [{ id: 'r', point: [1, 1], extensions: { gridsnap: { auto: true, labelOffset: null } } }])
    const { report } = toGridsnap(doc)
    return [report.some(l => /room r: not converted/.test(l)), report.join('; ')]
  })

  test('a room point inside a wall is reported as such, not as open', () => {
    const doc = plan(box(4, 4), [{ id: 'r', point: [0, 2] }])
    const { report } = toGridsnap(doc)
    return [report.some(l => /room r: .*point lies in a wall/.test(l)), report.join('; ')]
  })

  test('an opening on a curved wall sits where its arc point projects onto the straight wall', () => {
    // A half circle (bulge 1) on a 4 m chord: a quarter of the way round the arc is
    // 45 degrees from the start, which projects to R(1 - cos 45) along the chord.
    const wall = { id: 1, type: 'wall', x1: 0, y1: 0, x2: 4000, y2: 0, thickness: 100, bulge: 1 }
    const win = { id: 2, type: 'window', wallId: 1, t: 0.25, width: 600 }
    const gs = { version: 45, projectName: 'C', floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, walls: [wall], doors: [], windows: [win], areas: [], furniture: [], labels: [], dimensions: [] }] }
    const o = toOfp(gs).out.openings[0]
    const want = 2 * (1 - Math.SQRT1_2)
    return [Math.abs(o.position - want) < 0.001, `position ${o.position} m, want ${want.toFixed(4)} (t x chord would be 1)`]
  })

  test('storeys written to Gridsnap stack: a level + its wall height + the next storey\'s slab = the next level', () => {
    // Gridsnap ties them: raising a storey's wall height, or the slab under the
    // storey above, raises the storeys above.
    const doc = { openfloorplan: '0.0.1', levels: [
      { id: 'up', elevation: 2.65, height: 2.4 }, { id: 'gf', elevation: 0, height: 3.0 }, { id: 'top', elevation: 5.4, height: 2.4 }] }
    const { out } = toGridsnap(doc)
    const f = out.floors, bad = []
    for (let i = 0; i + 1 < f.length; i++) {
      if (f[i].level >= f[i + 1].level) bad.push(`floor ${i} at ${f[i].level} not below floor ${i + 1}`)
      else if (f[i].level + f[i].defaultWallHeight + f[i + 1].slabThickness !== f[i + 1].level) bad.push(`${f[i].name}: ${f[i].level} + ${f[i].defaultWallHeight} + ${f[i + 1].slabThickness} != ${f[i + 1].level}`)
    }
    return [f.length === 3 && !bad.length, bad.join('; ') || f.map(x => `${x.name} ${x.level}/${x.defaultWallHeight}/${x.slabThickness}`).join(', ')]
  })

  const samplesDir = options.samples ?? process.env.GRIDSNAP_SAMPLES
  if (!samplesDir) throw new DidNotRun('set --samples or GRIDSNAP_SAMPLES')
  const samples = []
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.json')) samples.push(p) } }
  try { walk(resolve(samplesDir)) } catch (e) { throw new DidNotRun(e.message) }
  const docs = samples.map(p => { try { return readGridsnap(p) } catch (e) { throw new DidNotRun(e.message) } })

  test('a window divided v2 or v3 has 2 or 3 leaves in OFP (samples)', () => {
    let n = 0; const bad = []
    for (const gs of docs) {
      const { out } = toOfp(gs)
      for (const f of gs.floors) for (const w of f.windows) {
        const want = { v2: 2, v3: 3 }[w.division]
        if (!want) continue
        n++
        const o = out.openings.find(x => x.id === String(w.id))
        if (o.leaves !== want) bad.push(`window ${w.id} ${w.division}: leaves ${o.leaves}`)
      }
    }
    if (!n) throw new DidNotRun('no sample has a window divided v2 or v3')
    return [!bad.length, `${n} divided windows; ${bad.join(', ') || 'all right'}`]
  })

  test('a curved wall is reported with the side it bows to, matching its room outline (samples)', () => {
    let n = 0; const bad = []
    for (const gs of docs) {
      const { out, report } = toOfp(gs)
      for (const f of gs.floors) for (const w of f.walls) {
        if (!w.bulge) continue
        n++
        const line = report.find(l => l.startsWith(`wall ${w.id}: curved`)) ?? ''
        const side = /bowing [\d.]+ m to its (left|right)/.exec(line)?.[1]
        // Independent check, from the room outlines Gridsnap stored: a room
        // whose point is on one side of the wall's chord but whose outline
        // crosses to the other, in the middle of the wall's span, has the arc there.
        const o = out.walls.find(x => x.id === String(w.id))
        const d = [o.end[0] - o.start[0], o.end[1] - o.start[1]], L = Math.hypot(...d), u = [d[0] / L, d[1] / L], nl = [-u[1], u[0]]
        const along = p => (p[0] - o.start[0]) * u[0] + (p[1] - o.start[1]) * u[1]
        const across = p => (p[0] - o.start[0]) * nl[0] + (p[1] - o.start[1]) * nl[1]
        let actual = null
        for (const r of out.rooms) {
          const ring = r.derived?.polygon?.outer ?? []
          const beyond = ring.filter(p => Math.abs(along(p) - L / 2) < L * 0.1 && Math.sign(across(p)) !== Math.sign(across(r.point)) && Math.abs(across(p)) > 0.2)
          if (beyond.length) actual = across(beyond[0]) > 0 ? 'left' : 'right'
        }
        if (!actual) bad.push(`wall ${w.id}: no room outline crosses its chord`)
        if (side !== actual) bad.push(`wall ${w.id}: report says ${side ?? 'no side'}, outline bows ${actual}`)
      }
    }
    if (!n) throw new DidNotRun('no sample has a curved wall')
    return [!bad.length, `${n} curved walls; ${bad.join(', ') || 'all right'}`]
  })

  test('a Gridsnap floor opening becomes an OFP floor opening on its level (samples)', () => {
    let n = 0; const bad = []
    for (const gs of docs) {
      const { out } = toOfp(gs)
      gs.floors.forEach((f, fi) => {
        for (const fo of f.floorOpenings ?? []) {
          n++
          const o = (out.floorOpenings ?? []).find(x => x.id === String(fo.id))
          const want = fo.points.map(p => [p.x / 1000, -p.y / 1000])
          if (!o) bad.push(`opening ${fo.id} missing`)
          else if (o.level !== out.levels[fi].id || JSON.stringify(o.polygon?.outer) !== JSON.stringify(want)) bad.push(`opening ${fo.id} wrong level or outline`)
        }
      })
    }
    if (!n) throw new DidNotRun('no sample has a floor opening')
    return [!bad.length, `${n} floor openings; ${bad.join(', ') || 'all right'}`]
  })

  test('Gridsnap sliding is a face slider and sliding-double slides within the opening (samples)', () => {
    let n = 0; const bad = []
    for (const gs of docs) {
      const { out } = toOfp(gs)
      for (const f of gs.floors) for (const d of f.doors ?? []) {
        const want = { sliding: ['slidingFace', undefined], 'sliding-double': ['sliding', 2] }[d.variant]
        if (!want) continue
        n++
        const o = out.openings.find(x => x.id === String(d.id))
        if (o.operation !== want[0] || o.leaves !== want[1]) bad.push(`door ${d.id} ${d.variant}: ${o.operation} ${o.leaves ?? ''}`)
      }
    }
    if (!n) throw new DidNotRun('no sample has a sliding door')
    return [!bad.length, `${n} sliding doors; ${bad.join(', ') || 'all right'}`]
  })

  test('a pocket door gets no side: Gridsnap has none to set (samples)', () => {
    let n = 0; const bad = []
    for (const gs of docs) {
      const { out, report } = toOfp(gs)
      for (const f of gs.floors) for (const d of f.doors ?? []) {
        if (!/^pocket/.test(d.variant ?? '')) continue
        n++
        const o = out.openings.find(x => x.id === String(d.id))
        if ('swingSide' in o) bad.push(`door ${d.id}: swingSide ${o.swingSide}`)
        if (report.some(l => l.startsWith(`door ${d.id}:`) && /side/.test(l))) bad.push(`door ${d.id}: a side reported`)
      }
    }
    if (!n) throw new DidNotRun('no sample has a pocket door')
    return [!bad.length, `${n} pocket doors; ${bad.join(', ') || 'all right'}`]
  })

  test('a Gridsnap stair turned 90 degrees rises east from its west end', () => {
    // At rotation 0 a stair rises up the screen; a positive rotation turns it clockwise on screen.
    const st = { id: 1, type: 'stairs', shape: 'straight', x: 0, y: 0, rotation: Math.PI / 2, width: 1000, length: 3000, steps: 16 }
    const gs = { version: 45, projectName: 'S', floors: [
      { name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [], labels: [], dimensions: [], stairs: [st] },
      { name: 'F', level: 2900, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [], labels: [], dimensions: [] }] }
    const o = toOfp(gs).out.stairs?.[0]
    const ok = o && Math.abs(o.start[0] + 1.5) < 1e-6 && Math.abs(o.start[1]) < 1e-6 && o.direction === 90 && o.from === 'level-0' && o.to === 'level-1'
    return [!!ok, o ? `start ${JSON.stringify(o.start)}, direction ${o.direction}, ${o.from} -> ${o.to}` : 'no OFP stair']
  })

  test('example 03\'s stair comes out as a Gridsnap stair on the ground floor', () => {
    const doc = example('03-two-level-house.json')
    const s = doc.stairs?.[0]
    if (!s) throw new DidNotRun('example 03 has no stair')
    const fi = doc.levels.findIndex(l => l.id === s.from)
    const st = toGridsnap(doc).out.floors[fi]?.stairs?.[0]
    const along = s.segments[0].length
    const ok = st && st.shape === 'straight' && st.steps === s.segments[0].risers && st.x === Math.round(s.start[0] * 1000) && st.y === -Math.round((s.start[1] + along / 2) * 1000)
    return [!!ok, st ? `${st.shape} ${st.steps} steps at ${st.x}, ${st.y}` : 'no Gridsnap stair']
  })

  test('a Gridsnap floor opening linked to its stair keeps the link in OFP', () => {
    const st = { id: 1, type: 'stairs', shape: 'straight', x: 0, y: 0, rotation: 0, width: 1000, length: 3000, steps: 16 }
    const fo = { id: 2, type: 'floorOpening', points: [{ x: -500, y: -1500 }, { x: 500, y: -1500 }, { x: 500, y: 1500 }, { x: -500, y: 1500 }], stair: { id: 1, floorIdx: 0 } }
    const gs = { version: 45, projectName: 'S', floors: [
      { name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [], labels: [], dimensions: [], stairs: [st] },
      { name: 'F', level: 2900, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [], labels: [], dimensions: [], floorOpenings: [fo] }] }
    const o = toOfp(gs).out.floorOpenings?.[0]
    return [o?.stair === '1', `stair link ${o?.stair}`]
  })

  test('Gridsnap stairs survive Gridsnap -> OFP -> Gridsnap: shape, turn, position, rotation (samples)', () => {
    let n = 0; const bad = []
    for (const gs of docs) {
      const { out } = toOfp(gs)
      const back = toGridsnap(out).out
      gs.floors.forEach((f) => {
        for (const st of f.stairs ?? []) {
          n++
          const level = out.stairs?.find(x => x.id === String(st.id))?.from
          const bf = back.floors.find(x => x.level === f.level)
          const t = bf?.stairs.find(x => x.x === st.x && x.y === st.y)
          const turn = a => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
          if (!level || !t) { bad.push(`stair ${st.id}: ${level ? 'not back at its position' : 'not converted'}`); continue }
          for (const k of ['shape', 'turn', 'width', 'length', 'steps']) if (t[k] !== st[k]) bad.push(`stair ${st.id} ${k}: ${st[k]} -> ${t[k]}`)
          if (Math.abs(turn(t.rotation) - turn(st.rotation ?? 0)) > 1e-6) bad.push(`stair ${st.id} rotation: ${st.rotation} -> ${t.rotation}`)
        }
      })
    }
    if (!n) throw new DidNotRun('no sample has a stair')
    if (!docs.some(gs => gs.floors.some(f => (f.stairs ?? []).some(s => s.shape === 'l-left')))) throw new DidNotRun('no sample has a mirrored L')
    if (!docs.some(gs => gs.floors.some(f => (f.stairs ?? []).some(s => s.shape === 'spiral')))) throw new DidNotRun('no sample has a spiral')
    return [!bad.length, `${n} stairs; ${bad.join(', ') || 'all right'}`]
  })

  test('a Gridsnap spiral turns clockwise on screen from a bottom step below its centre', () => {
    const st = { id: 1, type: 'stairs', shape: 'spiral', x: 0, y: 0, rotation: 0, width: 750, length: 1600, steps: 14, layout: { spiral: { sweepDeg: 360 } } }
    const gs = { version: 45, projectName: 'S', floors: [
      { name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [], labels: [], dimensions: [], stairs: [st] },
      { name: 'F', level: 2900, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [], labels: [], dimensions: [] }] }
    const o = toOfp(gs).out.stairs?.[0]
    // Clockwise on screen is clockwise on OFP's plan too: right turns. Heading west from 6 o'clock.
    const ok = o && o.segments.every(x => x.type === 'winder' && x.turn === 'right') && o.segments.reduce((n, x) => n + x.risers, 0) === 14 &&
      o.direction === 270 && Math.abs(o.start[0]) < 1e-6 && Math.abs(o.start[1] + 0.375) < 1e-6
    return [!!ok, o ? `start ${JSON.stringify(o.start)}, direction ${o.direction}, ${o.segments.map(x => x.type + ' ' + x.turn).join(', ')}` : 'no OFP stair']
  })

  test('storey slabs survive Gridsnap -> OFP -> Gridsnap: each storey keeps the slab beneath it (samples)', () => {
    let n = 0; const bad = []
    for (const gs of docs) {
      if (gs.floors.length < 2) continue
      const back = toGridsnap(toOfp(gs).out).out
      for (const f of gs.floors) {
        n++
        const t2 = back.floors.find(x => x.level === f.level)
        if (!t2) bad.push(`${f.name}: level ${f.level} missing`)
        else if (t2.slabThickness !== f.slabThickness || t2.defaultWallHeight !== f.defaultWallHeight) bad.push(`${f.name}: slab ${f.slabThickness} -> ${t2.slabThickness}, wall height ${f.defaultWallHeight} -> ${t2.defaultWallHeight}`)
      }
    }
    if (!docs.some(gs => new Set(gs.floors.map(f => f.slabThickness)).size > 1)) throw new DidNotRun('no sample has storeys with different slabs')
    return [!bad.length, `${n} storeys; ${bad.join(', ') || 'all right'}`]
  })

  test('a plan\'s stairwell keeps its own shape, and its stair cuts no other; one Gridsnap made follows its stair again', () => {
    const doc = example('03-two-level-house.json')
    const well = doc.floorOpenings?.find(x => x.stair)
    if (!well) throw new DidNotRun('example 03 has no floor opening linked to a stair')
    const { floors } = toGridsnap(doc).out
    const v = floors.flatMap(f => f.floorOpenings)[0], st = floors.flatMap(f => f.stairs)[0]
    const shape = JSON.stringify(v.points.map(p => [p.x / 1000, -p.y / 1000])) === JSON.stringify(well.polygon.outer)
    // The same with nothing naming the stair, and with no opening at all.
    const unnamed = { ...doc, floorOpenings: [{ ...well, stair: undefined }] }, none = { ...doc, floorOpenings: [] }
    const opening = d => toGridsnap(d).out.floors.flatMap(f => f.stairs)[0].opening
    const fl = more => ({ defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [], labels: [], dimensions: [], ...more })
    const theirs = toGridsnap(toOfp({ version: 45, floors: [fl({ name: 'G', level: 0, stairs: [{ id: 1, type: 'stairs', shape: 'straight', x: 0, y: 0, rotation: 0, width: 1000, length: 3000, steps: 16 }] }),
      fl({ name: 'F', level: 2900, floorOpenings: [{ id: 2, type: 'floorOpening', points: [{ x: -500, y: -1500 }, { x: 500, y: -1500 }, { x: 500, y: 1500 }, { x: -500, y: 1500 }], stair: { id: 1, floorIdx: 0 } }] })] }).out).out.floors
    const again = theirs[1].floorOpenings[0].stair?.id === theirs[0].stairs[0].id && theirs[0].stairs[0].opening === undefined
    return [shape && !v.stair && st.opening === 'none' && opening(unnamed) === 'none' && opening(none) === undefined && again, `shape kept ${shape}, link ${JSON.stringify(v.stair)}, stair opening ${st.opening}, unnamed ${opening(unnamed)}, no opening ${opening(none)}, Gridsnap's own linked again ${again}`]
  })

  test('rooms either side of a separator meet on its line, as Gridsnap\'s own adjoining areas do (example 02)', () => {
    const doc = example('02-open-plan-flat.json')
    const sep = doc.separators?.[0]
    if (!sep) throw new DidNotRun('example 02 has no separator')
    const areas = toGridsnap(doc).out.floors[0].areas
    const k = areas.find(a => a.name === 'Kitchen'), l = areas.find(a => a.name === 'Living room')
    if (!k || !l) return [false, 'rooms missing']
    // The separator is vertical; each room's edge nearest it, in Gridsnap mm.
    const x = Math.round(sep.start[0] * 1000)
    const kx = Math.max(...k.points.map(p => p.x)), lx = Math.min(...l.points.map(p => p.x))
    return [kx === x && lx === x, `kitchen ends at x ${kx}, living starts at ${lx}, separator at ${x}: gap ${lx - kx} mm`]
  })

  test('a straight stair whose top step is a landing keeps its footprint; a longer landing is not converted', () => {
    const doc = top => ({ walls: [], stairs: [{ id: 's', rise: 2.4, start: [2, -3], direction: 90, width: 1, segments: [{ type: 'flight', risers: 12, length: 2.2917 }, { type: 'landing', length: top }] }] })
    const st = toGridsnap(doc(0.2083)).out.floors[0].stairs[0]
    const long = toGridsnap(doc(1)).out.floors[0].stairs
    // 2.5 m eastwards from x = 2: centred at 3.25 m, 3 m down the screen.
    const ok = st && st.shape === 'straight' && st.x === 3250 && st.y === 3000 && st.length === 2500 && st.steps === 12 && !long.length
    return [!!ok, `${st ? `${st.shape} at ${st.x}, ${st.y}, ${st.length} long, ${st.steps} steps` : 'no Gridsnap stair'}; ${long.length} with a 1 m landing`]
  })

  test('an untyped item is written by its name where Gridsnap has the same thing, and left out otherwise', () => {
    const names = ['Carpet', 'Mirror', 'Bedside table', 'Shelf', 'Kitchen cabinet', 'Hood', 'Box', 'Railing']
    const doc = { walls: [], items: names.map((name, i) => ({ id: `i${i}`, type: 'other', name, position: [i, 0], width: 0.5, depth: 0.5 })) }
    const kinds = toGridsnap(doc).out.floors[0].furniture.map(f => f.kind).join(' ')
    return [kinds === 'rug mirror-rect bed-cabinet shelf kitchen-counter cooker-hood', kinds]
  })

  // One 3 m run along x under a worktop, its units facing down the plan.
  const kitchen = (items, over = {}) => toGridsnap({
    walls: [], worktops: [{ id: 'w', polygon: { outer: [[-3, -1], [3, -1], [3, 1], [-3, 1]] } }],
    items: [{ id: 'run', type: 'kitchenCabinet', position: [0, 0], width: 3, depth: 0.6, height: 0.87, ...over }, ...items]
  }).out.floors[0].furniture
  const brief = f => `${f.kind} x ${f.x - f.width / 2}..${f.x + f.width / 2} d ${f.depth} h ${f.height} e ${f.elevation}`

  test('a sink, hob and dishwasher in a run are whole units in gaps in it, at the run\'s depth and the worktop\'s height', () => {
    const f = kitchen([
      { id: 'sink', type: 'kitchenSink', position: [-0.6, 0.02], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7 },
      { id: 'hob', type: 'stovetop', position: [1.1, 0], width: 0.6, depth: 0.5, height: 0.02, elevation: 0.9 },
      { id: 'dw', type: 'dishwasher', position: [0.1, 0], width: 0.6, depth: 0.6, height: 0.85 }
    ])
    const got = f.map(brief).sort().join('; ')
    const want = ['dishwasher-integrated x -200..400 d 600 h 900 e undefined', 'kitchen-counter x -1500..-1000 d 600 h 900 e undefined',
      'kitchen-counter x 400..800 d 600 h 900 e undefined', 'sink x -1000..-200 d 600 h 900 e undefined', 'stove x 800..1500 d 600 h 900 e undefined']
    return [got === want.join('; ') && f.find(x => x.kind === 'stove').stove?.style === 'hob' && f.every(x => x.y === 0), got]
  })

  test('a run turned 90 degrees is cut in the right place', () => {
    // Turned 90 degrees clockwise, the run lies along y; the sink is 1 m up it.
    const f = kitchen([{ id: 'sink', type: 'kitchenSink', position: [0, 1], width: 0.8, depth: 0.5, elevation: 0.7, rotation: 90 }], { rotation: 90 })
    const at = f.map(x => `${x.kind} ${x.y - x.width / 2}..${x.y + x.width / 2}`).sort().join('; ')
    return [at === 'kitchen-counter -600..1500; sink -1500..-600', at]
  })

  test('a sink in an island is a unit of it, measured from the end Gridsnap measures from', () => {
    const f = kitchen([{ id: 'sink', type: 'kitchenSink', position: [0.7, 0], width: 0.8, depth: 0.5, elevation: 0.7 }], { type: 'kitchenIsland', width: 5.9, depth: 1.95 })
    // Unrotated in OFP is half a turn in Gridsnap, so its x runs from the right end.
    return [f.length === 1 && f[0].height === 900 && JSON.stringify(f[0].island) === '{"units":[{"kind":"sink","pos":2300}]}', JSON.stringify(f)]
  })

  test('an oven in a tall cabinet is one oven housing', () => {
    const f = kitchen([{ id: 'oven', type: 'oven', position: [0, 0], width: 0.6, depth: 0.6, height: 0.6, elevation: 0.8 }], { width: 0.6, height: 2.2 })
    return [f.length === 1 && brief(f[0]) === 'oven x -300..300 d 600 h 2200 e undefined', f.map(brief).join('; ')]
  })

  test('Gridsnap\'s built-in mounting heights are added on the way to OFP and taken off on the way back', () => {
    const furniture = [['wall-cabinet', {}], ['wall-cabinet', { elevation: 300, height: 800 }], ['sink', {}], ['tv', { elevation: 700 }], ['cooker-hood', {}], ['chair', {}]]
      .map(([kind, more], i) => ({ id: i + 1, type: 'furniture', kind, x: i * 1000, y: 0, width: 600, depth: 350, rotation: 0, ...more }))
    const gs = { version: 14, floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture, labels: [], dimensions: [], stairs: [] }] }
    const { out } = toOfp(gs)
    const got = out.items.map(i => `${i.elevation ?? 0}+${i.height}`).join(' ')
    const back = toGridsnap(out).out.floors[0].furniture
    const same = back.every((f, i) => f.elevation === furniture[i].elevation && f.height === furniture[i].height)
    const own = toGridsnap({ walls: [], items: [{ id: 'c', type: 'wallCabinet', position: [0, 0], width: 0.6, depth: 0.35, height: 0.86, elevation: 1.45 }] }).out.floors[0].furniture[0]
    return [got === '1.4+0.7 1.7+0.8 0+0.87 0.7+0.75 1.5+0.9 0+undefined' && same && own.elevation === 50 && own.height === 860, `${got}; back the same: ${same}; a cabinet at 1.45 m stored at ${own.elevation}`]
  })

  test('an L-shaped corner unit covers its L in OFP, not its box, and is one unit again in Gridsnap', () => {
    const bad = []
    for (const kind of ['kitchen-counter', 'wall-cabinet']) for (const corner of ['left', 'right']) for (const rotation of [0, Math.PI / 2, -Math.PI, -Math.PI / 2]) {
      const leg = kind === 'kitchen-counter' ? 600 : 350
      const it = { id: 1, type: 'furniture', kind, x: 2000, y: 3000, width: 900, depth: 1000, rotation, cabinet: { corner } }
      const gs = { version: 14, floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [it], labels: [], dimensions: [], stairs: [] }] }
      const { out } = toOfp(gs)
      const covers = (X, Y) => out.items.filter(o => {
        const a = (o.rotation ?? 0) * Math.PI / 180, dx = X - o.position[0], dy = Y - o.position[1]
        return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < o.width / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < o.depth / 2
      }).length
      // Gridsnap's own outline: a leg along the back (y towards +), one along +x (left) or -x (right).
      for (let lx = -433; lx < 450; lx += 40) for (let ly = -483; ly < 500; ly += 40) {
        const want = ly > 500 - leg || (corner === 'left' ? lx > 450 - leg : lx < leg - 450) ? 1 : 0
        const got = covers((2000 + lx * Math.cos(rotation) - ly * Math.sin(rotation)) / 1000, -(3000 + lx * Math.sin(rotation) + ly * Math.cos(rotation)) / 1000)
        if (got !== want) { bad.push(`${kind} ${corner} ${rotation.toFixed(2)} at ${lx}, ${ly}: ${got} parts, not ${want}`); ly = lx = 1e9 }
      }
      const back = toGridsnap(out).out.floors[0].furniture
      const b = back[0]
      if (back.length !== 1 || ['x', 'y', 'width', 'depth'].some(k => b[k] !== it[k]) || b.cabinet?.corner !== corner || Math.abs(Math.sin((b.rotation - rotation) / 2)) > 1e-6) bad.push(`${kind} ${corner} ${rotation.toFixed(2)} came back as ${JSON.stringify(back)}`)
    }
    return [!bad.length, bad.slice(0, 3).join('; ') || '16 units']
  })

  test('a mezzanine inside the walls of the level below gets its floor and its rooms', () => {
    const shell = [['a', [0, 0], [0, 10]], ['b', [0, 10], [6, 10]], ['c', [6, 10], [6, 0]], ['d', [6, 0], [0, 0]]]
      .map(([id, start, end], i, all) => ({ id, level: 'g', start, end, leftWidth: 0.3, rightWidth: 0, height: 5.2, connections: [{ at: 'end', to: all[(i + 1) % 4][0], toEnd: 'start' }] }))
    const doc = {
      levels: [{ id: 'g', elevation: 0, height: 2.5 }, { id: 'm', elevation: 2.7, height: 2.5 }],
      walls: [...shell, { id: 'rail', level: 'm', start: [0, 4.6], end: [6, 4.6], leftWidth: 0.025, rightWidth: 0.025, height: 1.1, construction: 'open', connections: [{ at: 'start', to: 'a' }, { at: 'end', to: 'c' }] }],
      rooms: [{ id: 'living', name: 'Living', level: 'g', point: [3, 5] }, { id: 'bed', name: 'Bed', level: 'm', point: [3, 2] }],
      floorOpenings: [{ id: 'void', level: 'm', polygon: { outer: [[0, 4.6], [6, 4.6], [6, 10], [0, 10]] } }]
    }
    const [g, m] = toGridsnap(doc).out.floors
    const box = ps => ps.length === 4 && [Math.min(...ps.map(p => p.x)), Math.max(...ps.map(p => p.x)), Math.min(...ps.map(p => p.y)), Math.max(...ps.map(p => p.y))].join(' ')
    const slab = m.slabs[0]
    const got = `ground: ${g.slabs.length} slabs, auto ${g.areas[0]?.auto}; mezzanine: ${m.slabs.length} slab ${slab && box(slab.boundary.points)}, room ${m.areas[0] && box(m.areas[0].points)} auto ${m.areas[0]?.auto}`
    return [got === 'ground: 0 slabs, auto true; mezzanine: 1 slab 0 6000 -10000 0, room 0 6000 -4570 0 auto undefined' && slab.boundary.kind === 'polygon', got]
  })

  test('a wall-mounted TV and a TV on a stand stay so, both ways', () => {
    const furniture = [{ tv: { mount: 'wall' } }, {}].map((more, i) => ({ id: i + 1, type: 'furniture', kind: 'tv', x: i * 2000, y: 0, width: 1300, depth: 80, rotation: 0, elevation: 700, ...more }))
    const { out } = toOfp({ version: 14, floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture, labels: [], dimensions: [], stairs: [] }] })
    const back = toGridsnap(out).out.floors[0].furniture.map(f => f.tv?.mount)
    const types = out.items.map(i => i.type).join(' ')
    return [types === 'tv tvStand' && back[0] === 'wall' && back[1] === undefined, `${types}; back: ${back.map(b => b ?? 'stand').join(', ')}`]
  })

  test('a legged item\'s height is its full height: written in a version Gridsnap does not raise, read from one it does', () => {
    const { out } = toGridsnap({ walls: [], items: [{ id: 's', type: 'barStool', position: [0, 0], width: 0.38, depth: 0.38, height: 0.75 }] })
    const old = version => toOfp({ version, floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], labels: [], dimensions: [], stairs: [],
      furniture: [{ id: 1, type: 'furniture', kind: 'dining-table', x: 0, y: 0, width: 1600, depth: 900, rotation: 0, height: 100 }] }] }).out.items[0].height
    return [out.version >= 30 && out.floors[0].furniture[0].height === 750 && old(14) === 0.75 && old(34) === 0.1, `version ${out.version}, stool ${out.floors[0].furniture[0].height}; a height of 100 read as ${old(14)} from version 14, ${old(34)} from 34`]
  })

  test('Gridsnap\'s kitchen units are cabinets under worktops in OFP, one worktop for each straight run, and the same units again', () => {
    const at = (id, kind, x, y, more = {}) => ({ id, type: 'furniture', kind, x, y, width: 600, depth: 600, rotation: 0, ...more })
    const furniture = [at(1, 'kitchen-counter', 300, 0), at(2, 'sink', 900, 0), at(3, 'dishwasher-integrated', 1500, 0), at(4, 'stove', 2100, 0, { stove: { style: 'hob-oven' } }), at(5, 'kitchen-counter', 2700, 0),
      at(6, 'kitchen-counter', 5000, 0, { width: 900, depth: 900, cabinet: { corner: 'left' } }), at(7, 'wall-cabinet', 300, 0, { depth: 350 })]
    const gs = { version: 34, floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture, labels: [], dimensions: [], stairs: [] }] }
    const { out } = toOfp(gs)
    const span = w => { const xs = w.polygon.outer.map(p => p[0]), ys = w.polygon.outer.map(p => p[1]); return `${Math.min(...xs)}..${Math.max(...xs)} ${Math.min(...ys)}..${Math.max(...ys)} at ${w.elevation}` }
    const got = out.worktops.map(span).join('; ')
    const h = out.items.map(i => i.height).join(' ')
    if (new Set(out.worktops.map(w => w.id)).size !== out.worktops.length) return [false, `worktop ids ${out.worktops.map(w => w.id)}`]
    const back = toGridsnap(out).out.floors[0].furniture
    const same = back.length === furniture.length && back.every((b, i) => ['x', 'y', 'width', 'depth', 'height', 'elevation'].every(k => b[k] === furniture[i][k]))
    return [got === '0..1.8 -0.3..0.3 at 0.9; 2.4..3 -0.3..0.3 at 0.9; 4.55..5.45 -0.45..0.15 at 0.9; 4.85..5.45 0.15..0.45 at 0.9' && h === '0.87 0.87 0.87 0.9 0.87 0.87 0.87 0.87 0.7' && same, `${got}; heights ${h}; back the same: ${same}`]
  })

  test('an island\'s seating overhang is its worktop\'s in OFP, on the right side, both ways', () => {
    const bad = []
    for (const seat of ['left', 'right', 'front', 'back']) for (const rotation of [0, Math.PI / 2, 2.5]) {
      const it = { id: 1, type: 'furniture', kind: 'kitchen-island', x: 4000, y: 3000, width: 2400, depth: 1200, rotation, island: { seat } }
      const { out } = toOfp({ version: 34, floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [it], labels: [], dimensions: [], stairs: [] }] })
      const [i] = out.items, [w] = out.worktops
      // 150 mm in from the seating edge is under the worktop and clear of the units.
      const l = { left: [-1050, 0], right: [1050, 0], front: [0, -450], back: [0, 450] }[seat]
      const p = [(4000 + l[0] * Math.cos(rotation) - l[1] * Math.sin(rotation)) / 1000, -(3000 + l[0] * Math.sin(rotation) + l[1] * Math.cos(rotation)) / 1000]
      const a = (i.rotation ?? 0) * Math.PI / 180, dx = p[0] - i.position[0], dy = p[1] - i.position[1]
      const onUnits = Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < i.width / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < i.depth / 2
      if (onUnits || !inside(p, w.polygon.outer)) bad.push(`${seat} ${rotation}: on units ${onUnits}`)
      const back = toGridsnap(out).out.floors[0].furniture[0]
      if (['x', 'y', 'width', 'depth'].some(k => Math.abs(back[k] - it[k]) > 1) || back.island?.seat !== seat) bad.push(`${seat} ${rotation} back: ${JSON.stringify(back)}`)
      // The same plan with no trace of Gridsnap in it.
      const bare = { walls: [], items: [{ ...i, vendor: undefined, catalogId: undefined, extensions: undefined }], worktops: [{ ...w, extensions: undefined }] }
      const own = toGridsnap(bare).out.floors[0].furniture[0]
      if (['x', 'y', 'width', 'depth'].some(k => Math.abs(own[k] - it[k]) > 1) || own.island?.seat !== seat || own.height !== 900) bad.push(`${seat} ${rotation} bare: ${JSON.stringify(own)}`)
    }
    return [!bad.length, bad.slice(0, 3).join('; ') || '12 islands']
  })

  test('a turned island whose corners are rounded keeps its overhang; a worktop that is not a rectangle still loses it, and says so', () => {
    const bad = []
    const make = (turn, places, ring) => {
      const a = -turn * Math.PI / 180, at = ([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + 3.1234, x * Math.sin(a) + y * Math.cos(a) + 3.4321].map(v => +v.toFixed(places))
      const { out, report } = toGridsnap({ walls: [], items: [{ id: 'i', type: 'kitchenIsland', position: at([0, 0]), width: 2.4, depth: 0.9, height: 0.87, rotation: turn }], worktops: [{ id: 'w', polygon: { outer: ring.map(at) } }] })
      return { f: out.floors[0].furniture[0], lost: /is not a rectangle over it/.test(report.join('\n')) }
    }
    const top = [[-1.2, -0.75], [1.2, -0.75], [1.2, 0.45], [0, 0.45], [-1.2, 0.45]], flush = [[-1.2, -0.45], [1.2, -0.45], [1.2, 0.45], [-1.2, 0.45]]
    for (const turn of [0, 17, 30, 45, 73, 200]) for (const places of [2, 3, 6]) {
      const { f, lost } = make(turn, places, top)
      if (lost || f.island?.seat !== 'front' || Math.abs(f.width - 2400) > 10 || Math.abs(f.depth - 1200) > 10) bad.push(`${turn} at ${places} places: ${f.width} x ${f.depth} ${f.island?.seat}`)
      const own = make(turn, places, flush)
      if (own.lost || own.f.island?.seat) bad.push(`flush, ${turn} at ${places} places: ${own.f.island?.seat}, lost ${own.lost}`)
    }
    const shapes = { 'corner cut off': [[-1.2, -0.75], [1.1, -0.75], [1.2, -0.65], [1.2, 0.45], [-1.2, 0.45]], notched: [[-1.2, -0.75], [0, -0.75], [0, -0.6], [0.2, -0.6], [0.2, -0.75], [1.2, -0.75], [1.2, 0.45], [-1.2, 0.45]] }
    for (const [name, ring] of Object.entries(shapes)) if (!make(17, 3, ring).lost) bad.push(`${name}: not said to be lost`)
    return [!bad.length, bad.slice(0, 3).join('; ') || '36 islands, 2 other shapes']
  })

  test('kitchens as people draw them: hob over oven, sinks across joints, in gaps and turned, two islands under one top', () => {
    const top = [{ id: 'w', polygon: { outer: [[-3, -0.5], [3, -0.5], [3, 0.5], [-3, 0.5]] } }]
    const make = items => { const { out, report } = toGridsnap({ walls: [], worktops: top, items }); return { f: out.floors[0].furniture, report: report.join('\n') } }
    const cab = (id, x, width) => ({ id, type: 'kitchenCabinet', position: [x, 0], width, depth: 0.6, height: 0.87 })
    const sink = (x, more) => ({ id: 'sink', type: 'kitchenSink', position: [x, 0], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7, ...more })
    const hob = { id: 'hob', type: 'stovetop', position: [-0.8, 0], width: 0.6, depth: 0.5, height: 0.02, elevation: 0.9 }
    const oven = { id: 'oven', type: 'oven', position: [-0.8, 0], width: 0.6, depth: 0.6, height: 0.6, elevation: 0.1 }
    const show = f => f.map(x => `${x.kind}${x.stove ? `/${x.stove.style}` : ''} ${x.x - x.width / 2}..${x.x + x.width / 2}${x.elevation ? ` e${x.elevation}` : ''} h${x.height}`).sort().join('; ')
    const cases = [
      ['oven in the run', [cab('run', 0, 3), hob, oven, sink(0.7)], 'kitchen-counter -1500..-1100 h900; kitchen-counter -500..300 h900; kitchen-counter 1100..1500 h900; sink 300..1100 h900; stove/hob-oven -1100..-500 h900'],
      ['oven in a gap', [cab('a', -1.6, 1), cab('b', 0, 1), hob, oven], 'kitchen-counter -2100..-1100 h900; kitchen-counter -500..500 h900; stove/hob-oven -1100..-500 h900'],
      ['across a joint', [cab('a', -0.5, 1), cab('b', 0.5, 1), sink(0.1)], 'kitchen-counter -1000..-300 h900; kitchen-counter 500..1000 h900; sink -300..500 h900'],
      ['on a joint', [cab('a', -0.5, 1), cab('b', 0.5, 1), sink(0)], 'kitchen-counter -1000..-400 h900; kitchen-counter 400..1000 h900; sink -400..400 h900'],
      ['in a gap', [cab('a', -0.9, 1), cab('b', 0.9, 1), sink(0)], 'kitchen-counter -1400..-400 h900; kitchen-counter 400..1400 h900; sink -400..400 h900'],
      ['turned', [cab('run', 0, 3), sink(0, { width: 0.5, depth: 0.8, rotation: 90 })], 'kitchen-counter -1500..-400 h900; kitchen-counter 400..1500 h900; sink -400..400 h900']
    ]
    const bad = cases.map(([name, items, want]) => { const got = show(make(items).f); return got === want ? null : `${name}: ${got}` }).filter(Boolean)
    const two = make([{ ...cab('i1', -0.6, 1.2), type: 'kitchenIsland' }, { ...cab('i2', 0.6, 1.2), type: 'kitchenIsland' }])
    if (two.f.some(x => x.width !== 1200 || x.island)) bad.push(`two islands: ${JSON.stringify(two.f)}`)
    if (/no cabinet under it/.test(make(cases[0][1]).report)) bad.push('says no cabinet is under the hob')
    return [!bad.length, bad.join(' || ') || `${cases.length + 1} kitchens`]
  })

  test('a wall-hung item is on its wall\'s storey, and a plan with no levels, or rooms with only stored outlines, gets its floor', () => {
    const w = (id, level, y) => ({ id, level, start: [0, y], end: [4, y], leftWidth: 0.05, rightWidth: 0.05 })
    const up = toGridsnap({ levels: [{ id: 'g', elevation: 0, height: 2.4 }, { id: 'f', elevation: 2.6, height: 2.4 }], walls: [w('a', 'g', 0), w('b', 'f', 0)], items: [{ id: 'tv', type: 'tv', host: { wall: 'b', position: 1 }, derived: { position: [1, 0.1], rotation: 0 }, width: 1.2, depth: 0.08, height: 0.7, elevation: 1 }] }).out.floors.map(f => f.furniture.length).join(' ')
    const s = (id, start, end) => ({ id, start, end, connections: [{ at: 'start', to: 'x' }, { at: 'end', to: 'x' }] })
    const patio = toGridsnap({ walls: [], separators: [s('1', [0, 0], [3, 0]), s('2', [3, 0], [3, 3]), s('3', [3, 3], [0, 3]), s('4', [0, 3], [0, 0])], rooms: [{ id: 'p', point: [1, 1] }] }).out.floors[0].slabs.length
    const stored = toGridsnap({ walls: [], rooms: [{ id: 'p', point: [1, 1], derived: { polygon: { outer: [[0, 0], [2, 0], [2, 2], [0, 2]] } } }] }).out.floors[0].slabs.length
    return [up === '0 1' && patio === 1 && stored === 1, `items per storey ${up}; patio slabs ${patio}; stored outline slabs ${stored}`]
  })

  test('Gridsnap railings are open walls in OFP and the same railings again (samples)', () => {
    const bad = []; let n = 0
    for (const gs of docs) for (const [fi, f] of gs.floors.entries()) for (const g of f.guardings ?? []) {
      if (g.host) continue
      n++
      const { out } = toOfp(gs)
      const walls = out.walls.filter(w => w.id === String(g.id) || w.id.startsWith(`${g.id}.`))
      if (walls.length !== g.points.length - 1 || walls.some(w => w.construction !== 'open' || w.height !== (g.height ?? 1100) / 1000 || w.material.material !== { wood: 'wood', steel: 'metal', glass: 'glass' }[g.material ?? 'wood'])) bad.push(`railing ${g.id}: ${JSON.stringify(walls)}`)
      const { id: _, ...back } = toGridsnap(out).out.floors[fi].guardings[0] ?? {}, { id: __, ...was } = { height: 1100, ...g }
      const sorted = o => JSON.stringify(Object.entries(o).sort())
      if (sorted(back) !== sorted(was)) bad.push(`railing ${g.id} back: ${JSON.stringify(back)}`)
    }
    if (n < 2) throw new DidNotRun('fewer than two samples have a railing')
    return [!bad.length, bad.join('; ') || `${n} railings`]
  })

  test('open walls that meet are one Gridsnap railing, bound a room without `auto`, close no floor, and stay walls where a gate stands in them', () => {
    const rail = (id, start, end, connections = []) => ({ id, start, end, leftWidth: 0.025, rightWidth: 0.025, height: 1.1, construction: 'open', material: { material: 'glass' }, connections })
    const walls = [...box(6, 6), rail('r1', [4, 6], [4, 4], [{ at: 'end', to: 'r2', toEnd: 'start' }]), rail('r2', [4, 4], [6, 4])]
    const make = more => toGridsnap({ walls, rooms: [{ id: 'hall', point: [1, 1] }], ...more }).out.floors[0]
    const f = make(), gate = make({ openings: [{ id: 'g', wall: 'r2', kind: 'gate', position: 1, width: 0.8 }] })
    const deck = toGridsnap({ walls: [rail('a', [0, 0], [3, 0]), rail('b', [3, 0], [3, 3]), rail('c', [3, 3], [0, 3]), rail('d', [0, 3], [0, 0])].map((w, i, all) => ({ ...w, connections: [{ at: 'end', to: all[(i + 1) % 4].id, toEnd: 'start' }] })), rooms: [{ id: 'deck', point: [1, 1] }] }).out.floors[0]
    const line = f.guardings[0]?.points.map(p => `${p.x},${p.y}`).join(' ')
    const got = `${f.guardings.length} railing ${line} ${f.guardings[0]?.material}, ${f.walls.length} walls, auto ${f.areas[0]?.auto}, area corners ${f.areas[0]?.points.length}; with a gate ${gate.guardings.length} railing, ${gate.walls.length} walls; deck ${deck.guardings.length} railing, ${deck.slabs.length} floor`
    return [f.guardings.length === 1 && f.guardings[0].points.length === 3 && f.walls.length === 4 && f.areas[0].auto === undefined && f.areas[0].points.length === 6 && gate.guardings.length === 1 && gate.walls.length === 5 && deck.guardings.length === 1 && deck.slabs.length === 1, got]
  })

  test('a balcony outside an upper storey\'s walls gets a floor beside the one inside them; a patio on the ground does not', () => {
    const levels = [{ id: 'g', elevation: 0, height: 2.4 }, { id: 'f', elevation: 2.6, height: 2.4 }]
    const outer = [[0, 6], [6, 6], [6, 8], [0, 8]]
    const { floors } = toGridsnap({ levels, walls: ['g', 'f'].flatMap(l => box(6, 6).map(w => ({ ...w, id: l + w.id, level: l, connections: w.connections.map(c => ({ ...c, to: l + c.to })) }))),
      rooms: [{ id: 'a', level: 'g', point: [1, 1] }, { id: 'b', level: 'f', point: [1, 1] }], areas: [{ id: 'patio', level: 'g', polygon: { outer } }, { id: 'balcony', level: 'f', polygon: { outer } }] }).out
    const kinds = floors.map(f => f.slabs.map(s => s.boundary.kind === 'walls' ? 'walls' : s.boundary.points.map(p => `${p.x},${p.y}`).join(' ')).join(' + ') || 'own')
    return [kinds[0] === 'own' && kinds[1] === '0,-6000 6000,-6000 6000,-8000 0,-8000 + walls', kinds.join(' | ')]
  })

  test('every sample is valid OFP, there and back again', () => {
    const bad = []
    for (const [i, gs] of docs.entries()) for (const [way, doc] of [['once', toOfp(gs).out], ['again', toOfp(toGridsnap(toOfp(gs).out).out).out]]) {
      const { problems } = checkDoc(checks, JSON.parse(JSON.stringify(doc)))
      if (problems.length) bad.push(`${samples[i].split(/[\\/]/).at(-1)} ${way}: ${problems[0]}`)
    }
    return [!bad.length, bad.slice(0, 4).join('; ') || `${docs.length} samples`]
  })

  test('a wide single pane stays one pane in Gridsnap, and its own division comes back', () => {
    const made = toGridsnap({ walls: box(6, 6), openings: [{ id: 'w', wall: 'n1', kind: 'window', position: 3, width: 2.4 }, { id: 'n', wall: 'n2', kind: 'window', position: 3, width: 1 }] }).out.floors[0].windows.map(w => w.division ?? 'auto').join(' ')
    const gs = { version: 34, floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [{ id: 1, type: 'wall', x1: 0, y1: 0, x2: 9000, y2: 0, thickness: 100 }], doors: [], areas: [], furniture: [], labels: [], dimensions: [], stairs: [],
      windows: ['single', 'h2', 'cross', 'v3', undefined].map((division, i) => ({ id: i + 2, type: 'window', wallId: 1, t: 0.1 + i * 0.2, width: 1200, ...(division ? { division } : {}) })) }] }
    const back = toGridsnap(toOfp(gs).out).out.floors[0].windows.map(w => w.division ?? 'auto').join(' ')
    return [made === 'single auto' && back === 'single h2 cross v3 auto', `${made}; back ${back}`]
  })

  test('the hole Gridsnap cuts for a stair by itself is in OFP, its shape, and is Gridsnap\'s to cut again', () => {
    const fl = more => ({ defaultWallHeight: 2700, slabThickness: 200, walls: [], doors: [], windows: [], areas: [], furniture: [], labels: [], dimensions: [], ...more })
    const plan = more => ({ version: 45, floors: [fl({ name: 'G', level: 0, stairs: [{ id: 1, type: 'stairs', x: 0, y: 0, rotation: 0, width: 1000, steps: 16, ...more }] }), fl({ name: 'F', level: 2900 })] })
    const area = r => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0)) / 2
    const straight = toOfp(plan({ shape: 'straight', length: 3000 })).out, l = toOfp(plan({ shape: 'l-right', length: 2600, rotation: Math.PI / 2, layout: { version: 2, countMode: 'manual', going: 250, flightRisers: [8, 8] } })).out
    const [a, b] = [straight, l].map(o => o.floorOpenings?.[0])
    const back = toGridsnap(straight).out.floors
    const none = toOfp(plan({ shape: 'straight', length: 3000, opening: 'none' })).out.floorOpenings
    const got = `straight ${a?.level} ${a?.polygon.outer.length} corners ${area(a?.polygon.outer ?? []).toFixed(2)} m2; L ${b?.polygon.outer.length} corners ${area(b?.polygon.outer ?? []).toFixed(2)} m2; back ${back[1].floorOpenings.length} openings, stair ${back[0].stairs[0].opening}; told none: ${none?.length ?? 0}`
    return [got === 'straight level-1 4 corners 3.00 m2; L 6 corners 4.50 m2; back 0 openings, stair undefined; told none: 0', got]
  })

  test('kitchens on walls, on plinths and in islands are fitted, and nothing vanishes', () => {
    const top = [{ id: 'w', polygon: { outer: [[-2, -0.6], [2, -0.6], [2, 0.6], [-2, 0.6]] } }]
    const kinds = d => { const { out, report } = toGridsnap(d); return [out.floors[0].furniture.map(f => `${f.kind} ${f.width} h${f.height}${f.elevation ? ` e${f.elevation}` : ''}`).sort().join('; '), report.join('\n')] }
    const sink = { id: 'sink', type: 'kitchenSink', position: [0, 0], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7 }
    const run = more => ({ id: 'run', type: 'kitchenCabinet', position: [0, 0], width: 3, depth: 0.6, height: 0.87, ...more })
    const want = 'kitchen-counter 1100 h900; kitchen-counter 1100 h900; sink 800 h900'
    const hang = it => ({ ...it, position: undefined, host: { wall: 'n1', position: 1 }, derived: { position: it.position, rotation: 0 } })
    const cases = { plinth: [{ walls: [], worktops: top, items: [run({ elevation: 0.15, height: 0.72 }), sink] }, want], low: [{ walls: [], worktops: top, items: [run({ height: 0.72 }), sink] }, want],
      hosted: [{ walls: box(9, 9), worktops: top, items: [hang(run()), hang(sink)] }, want] }
    const bad = Object.entries(cases).map(([k, [d, w]]) => { const [got] = kinds(d); return got === w ? null : `${k}: ${got}` }).filter(Boolean)
    const [island, said] = kinds({ walls: [], worktops: top, items: [run({ id: 'i', type: 'kitchenIsland', depth: 1 }), { id: 'hob', type: 'stovetop', position: [0, 0], width: 0.6, depth: 0.5, height: 0.02, elevation: 0.9 }, { id: 'oven', type: 'oven', position: [0, 0], width: 0.6, depth: 0.6, height: 0.6, elevation: 0.2 }] })
    if (!/kitchen-island/.test(island) || /as one Gridsnap stove/.test(said) || !/item oven: written as a unit of the island/.test(said)) bad.push(`island: ${island} ${said}`)
    return [!bad.length, bad.join(' || ') || 'plinth, low, hosted, island']
  })

  test('floors: a stated footprint is the floor, and every balcony gets one wherever it lies', () => {
    const levels = [{ id: 'g', elevation: 0, height: 2.4 }, { id: 'f', elevation: 2.6, height: 2.4, footprint: [[0, 0], [3, 0], [3, 6], [0, 6]] }]
    const f = toGridsnap({ levels, walls: [], rooms: [{ id: 'r', level: 'f', point: [1, 1] }] }).out.floors[1].slabs
    let missing = 0, needless = 0
    for (let i = 0; i < 40; i++) {
      const y = i * 0.13, d = 0.7 + (i % 5) * 0.2, ring = (a, b) => [[1, a], [4, a], [4, b], [1, b]]
      const at = [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 2.6 }]
      const walls = box(6, 6).map(w => ({ ...w, level: 'f', start: [w.start[0], w.start[1] + y], end: [w.end[0], w.end[1] + y] }))
      if (toGridsnap({ levels: at, walls, areas: [{ id: 'b', level: 'f', polygon: { outer: ring(y - 0.1 - d, y - 0.1) } }] }).out.floors[1].slabs.length !== 2 - 1) missing++
      if (toGridsnap({ levels: at, walls, areas: [{ id: 'b', level: 'f', polygon: { outer: ring(y + 1, y + 1 + d) } }] }).out.floors[1].slabs.length) needless++
    }
    return [f.length === 1 && f[0].boundary.points.length === 4 && Math.max(...f[0].boundary.points.map(p => p.x)) === 3000 && !missing && !needless, `footprint ${JSON.stringify(f[0]?.boundary)}; balconies with no floor ${missing}, areas inside given one ${needless}`]
  })

  test('a railing at a corner leaves the wall where it is; a stair is cut by its own storey\'s opening only', () => {
    const wall = { id: 'w', start: [0, 0], end: [5, 0], leftWidth: 0.3, rightWidth: 0, connections: [{ at: 'end', to: 'r', toEnd: 'start' }] }
    const r = { id: 'r', start: [5, 0], end: [5, -3], leftWidth: 0.025, rightWidth: 0.025, construction: 'open', material: { material: 'wood' } }
    const [with_, without] = [[wall, r], [{ ...wall, connections: [] }]].map(walls => { const w = toGridsnap({ walls }).out.floors[0].walls[0]; return [w.x1, w.y1, w.x2, w.y2].join() })
    const tall = toGridsnap({ walls: [], stairs: [{ id: 's', from: 'a', to: 'b', start: [0, 0], direction: 0, width: 1, segments: [{ type: 'flight', risers: 12, length: 3 }] }], levels: ['a', 'b', 'c'].map((id, i) => ({ id, elevation: i * 2.7, height: 2.5 })), floorOpenings: [{ id: 'o', level: 'c', polygon: { outer: [[-1, -1], [1, -1], [1, 4], [-1, 4]] } }] }).out.floors[0].stairs[0].opening
    return [with_ === without && tall === undefined, `wall ${with_} with a railing, ${without} without; stair opening ${tall}`]
  })

  test('what Gridsnap alone draws on a storey comes back, and what does not is said (samples)', () => {
    let n = 0; const bad = []
    for (const gs of docs) {
      if (!(gs.version >= 7)) continue
      const { out, report } = toGridsnap(toOfp(gs).out)
      for (const [i, f] of gs.floors.entries()) for (const k of ['roofs', 'terraces', 'ceilings', 'slabs']) for (const e of f[k] ?? []) {
        n++
        if (!out.floors[i][k].some(x => JSON.stringify(x.points ?? x.boundary ?? [x.x, x.y]) === JSON.stringify(e.points ?? e.boundary ?? [e.x, e.y])) && !report.some(l => l.includes(`${k} ${e.id} from Gridsnap not written back`))) bad.push(`${k} ${e.id}`)
      }
      if (gs.floors.some(f => f.furniture.some(x => x.finishes)) && !report.some(l => /not written back: .*finishes \(\d+\)/.test(l))) bad.push('finishes lost with nothing said')
    }
    if (!n) throw new DidNotRun('no sample has a roof, terrace, ceiling or slab')
    return [!bad.length, bad.slice(0, 5).join(', ') || `${n} elements`]
  })

  test('an oven on the floor at worktop height is a cooker', () => {
    const f = kitchen([{ id: 'oven', type: 'oven', position: [5, 0], width: 0.6, depth: 0.6, height: 0.9 }]).filter(x => x.kind !== 'kitchen-counter')
    return [f.length === 1 && f[0].kind === 'stove' && f[0].stove === undefined && f[0].height === 900, f.map(brief).join('; ')]
  })

  test('example 06\'s shape of stair, a U with a middle flight, survives OFP -> Gridsnap -> OFP', () => {
    const stair = { id: 's', from: 'g', to: 'f', start: [8.15, 3.3], direction: 90, width: 1, segments: [{ type: 'flight', risers: 3, length: 0.45 }, { type: 'landing', turn: 'right' }, { type: 'flight', risers: 9, length: 1.8 }, { type: 'landing', turn: 'right' }, { type: 'flight', risers: 4, length: 0.675 }] }
    const { out } = toGridsnap({ levels: [{ id: 'g', elevation: 0, height: 2.4 }, { id: 'f', elevation: 2.6, height: 2.4 }], walls: [], stairs: [stair] })
    const st = out.floors[0].stairs[0]
    if (!st) return [false, 'no Gridsnap stair']
    // East 0.45 + 1 m to x = 9.6, then back 1 + 0.675 m to 7.925: centred at 8.7625. Across, y 3.8 down to 0.
    const placed = st.shape === 'u' && st.layout.uLayout === 'three-flight' && st.flightGap === 1800 && st.steps === 16 && st.x === 8763 && st.y === -1900
    const back = toOfp(out).out.stairs[0]
    const same = JSON.stringify(back.segments) === JSON.stringify(stair.segments) && Math.hypot(back.start[0] - 8.15, back.start[1] - 3.3) < 0.002 && back.direction === 90
    return [placed && same, `${JSON.stringify(st)} -> start ${back.start}`]
  })

  test('Gridsnap\'s automatic window panes, and a pane too wide to hinge, are read as it shows them and written back as they were', () => {
    const wall = { id: 1, type: 'wall', x1: 0, y1: 0, x2: 12000, y2: 0, thickness: 100 }
    const win = (id, x, width, more) => ({ id, type: 'window', wallId: 1, t: x / 12000, width, sillHeight: 900, headHeight: 2100, ...more })
    const windows = [win(2, 1500, 1800), win(3, 4000, 1800, { division: 'single' }), win(4, 6000, 900), win(5, 9000, 3000), win(6, 11200, 1300, { variant: 'casement' }), win(7, 7200, 900, { sillHeight: 50 }), win(8, 300, 500, { sillHeight: 0, variant: 'casement' })]
    const gs = { version: 14, floors: [{ name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [wall], doors: [], windows, areas: [], furniture: [], labels: [], dimensions: [], stairs: [] }] }
    const { out } = toOfp(gs)
    const got = out.openings.map(o => `${o.operation} ${o.leaves ?? 1}`).join(', ')
    const back = toGridsnap(out).out.floors[0].windows.slice(0, 1).concat(toGridsnap(out).out.floors[0].windows.slice(2, 4)).every(w => w.variant === undefined && w.division === undefined)
    return [got === 'sideHung 2, fixed 1, sideHung 1, fixed 2, sideHung 1, fixed 1, sideHung 1' && back && toGridsnap(out).out.floors[0].windows[5].variant === undefined, `${got}; back as they were: ${back}`]
  })

  test('a bay whose walls have all their width outside gives the room its bay, and nothing behind the walls', () => {
    // The front wall runs right to left with a three-sided bay in it, each wall's
    // width on its left, the outside.
    const pts = [[6, 0], [4.9, 0], [4.4, -0.8], [3.2, -0.8], [2.7, 0], [0, 0], [0, 4], [6, 4]]
    const walls = pts.map((p, i) => ({ id: `w${i}`, start: p, end: pts[(i + 1) % pts.length], leftWidth: 0.3, rightWidth: 0, connections: [{ at: 'end', to: `w${(i + 1) % pts.length}`, toEnd: 'start' }] }))
    const bad = []
    // As drawn, with a wall turned round, and with the width on both sides.
    const turned = walls.map(w => w.id !== 'w2' ? { ...w, connections: w.connections.map(c => c.to === 'w2' ? { ...c, toEnd: 'end' } : c) } : { ...w, start: w.end, end: w.start, leftWidth: 0, rightWidth: 0.3, connections: [{ at: 'start', to: 'w3', toEnd: 'start' }] })
    for (const [name, ws] of [['as drawn', walls], ['one wall turned round', turned]]) {
      const o = roomOutline(plan(ws, []), { id: 'r', point: [3, 2] })
      const want = ringArea(pts)
      if (o.open || o.polygon.length !== pts.length || Math.abs(ringArea(o.polygon) - want) > 0.03 || !pts.every(p => o.polygon.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.02))) bad.push(`${name}: ${o.open ? 'open' : `${o.polygon.length} points, ${ringArea(o.polygon).toFixed(3)} m² (want ${pts.length}, ${want.toFixed(3)})`}`)
    }
    return [!bad.length, bad.join('; ') || 'as drawn, and with a wall turned round']
  })

  test('a wall bent only slightly, or bowed in short pieces, bounds its room at its face', () => {
    const bad = []
    const bow = n => Array.from({ length: n + 1 }, (_, i) => { const a = Math.PI * (0.25 + 0.5 * i / n); return [3 + 2 * Math.cos(a), 2 * Math.sin(Math.PI / 4) - 2 * Math.sin(a)] })
    for (const [name, front] of [['5 degrees', [[3, -3 * Math.tan(Math.PI / 36)]]], ['14 degrees', [[3, -3 * Math.tan(14 * Math.PI / 180)]]], ['a bow of 16', bow(16)]]) {
      const pts = [[6, 0], ...front, [0, 0], [0, 4], [6, 4]]
      const walls = pts.map((p, i) => ({ id: `w${i}`, start: p, end: pts[(i + 1) % pts.length], leftWidth: 0.3, rightWidth: 0, connections: [{ at: 'end', to: `w${(i + 1) % pts.length}`, toEnd: 'start' }] }))
      const o = roomOutline(plan(walls, []), { id: 'r', point: [3, 2] }), want = ringArea(pts)
      if (o.open || Math.abs(ringArea(o.polygon) - want) > 0.05) bad.push(`${name}: ${o.open ? 'open' : ringArea(o.polygon).toFixed(3)} m² (want ${want.toFixed(3)})`)
    }
    return [!bad.length, bad.join('; ') || 'three fronts']
  })

  test('a level too far across to draw leaves its rooms as names, and does not fail', () => {
    const doc = plan([...box(4, 4), wall('far', [90000, 0], [90001, 0])], [{ id: 'r', name: 'Den', point: [1, 1] }])
    const r = ofpToGridsnap(doc)
    return [r.gridsnap.floors[0].labels[0]?.text === 'Den' && r.entries.some(e => e.elementId === 'r' && /too far across/.test(e.text)), JSON.stringify(r.entries.map(e => e.text))]
  })

  test('levels that state no height give a report with no hole in it', () => {
    const r = ofpToGridsnap({ openfloorplan: '0.0.1', levels: [{ id: 'a' }, { id: 'b', elevation: 2.4 }], walls: [] })
    return [r.entries.length > 0 && !r.entries.some(e => /undefined|NaN/.test(e.text)), JSON.stringify(r.entries.map(e => e.text))]
  })

  const names = readdirSync(join(dir, 'examples')).filter(n => n.endsWith('.json'))
  const plain = () => ({ version: 45, projectName: 'P', floors: [{ id: 'g', name: 'G', level: 0, defaultWallHeight: 2700, slabThickness: 200, walls: [{ id: 1, type: 'wall', x1: 0, y1: 0, x2: 4000, y2: 0, thickness: 100, bulge: 0.2 }], furniture: [{ id: 3, type: 'furniture', kind: 'sofa', x: 900, y: 900, width: 1800, depth: 800, rotation: 0 }], roofs: [{ id: 9 }], underlay: { src: 'data:image/png;base64,AA' } }] })

  test('every report entry is well formed, and names an element of the plan it is about', () => {
    const KINDS = ['lost', 'changed', 'appOnly', 'info'], bad = []
    let n = 0
    const see = (name, entries, ofp, extra = []) => {
      const ids = new Set([...extra, ...Object.values(ofp).filter(Array.isArray).flat().map(e => e.id)])
      for (const e of entries) {
        n++
        if (!KINDS.includes(e.kind) || typeof e.text !== 'string' || !e.text || /undefined|NaN|\[object/.test(e.text)) bad.push(`${name}: ${JSON.stringify(e)}`)
        if ((e.fileLevel === true) === (typeof e.elementId === 'string')) bad.push(`${name}: neither or both of element and file: ${JSON.stringify(e)}`)
        if ((e.kind === 'appOnly') !== (e.app === 'gridsnap')) bad.push(`${name}: app: ${JSON.stringify(e)}`)
        if (e.elementId !== undefined && !ids.has(e.elementId)) bad.push(`${name}: no element ${e.elementId}: ${e.text}`)
      }
    }
    for (const name of names) { const ofp = example(name); see(name, ofpToGridsnap(ofp).entries, ofp) }
    if (!n) throw new DidNotRun('the examples gave no entries')
    const r = gridsnapToOfp(plain())
    see('constructed', r.entries, r.ofp)
    const has = (kind, id, re) => r.entries.some(e => e.kind === kind && e.elementId === id && re.test(e.text))
    if (!has('changed', '1', /^curved/)) bad.push('the curved wall is not a changed entry on wall 1')
    if (!has('appOnly', 'level-g', /roofs/)) bad.push('the roof is not an appOnly entry on its level')
    if (!has('changed', 'level-g', /background image/)) bad.push('the background image is not a changed entry on its level')
    return [!bad.length, bad.slice(0, 5).join('; ') || `${n} entries`]
  })

  test('OFP to Gridsnap: an element said to be lost is not written, each left-out list has an entry per element', () => {
    const doc = { openfloorplan: '0.0.1', walls: box(4, 4), separators: [{ id: 's1', start: [0, 1], end: [4, 1] }], images: [{ id: 'i1' }, { id: 'i2' }], items: [{ id: 'x', type: 'other', name: 'Thing', position: [1, 1], width: 1, depth: 1 }], openings: [{ id: 'o', wall: 'gone', kind: 'door', position: 1, width: 0.9 }] }
    const r = ofpToGridsnap(doc)
    const lost = r.entries.filter(e => e.kind === 'lost').map(e => e.elementId).sort().join()
    return [lost === 'i1,i2,o,s1,x' && r.gridsnap.floors[0].furniture.length === 0 && r.gridsnap.floors[0].doors.length === 0, lost]
  })

  test('what is not a Gridsnap plan is refused; a plan whose floor leaves out empty lists is read', () => {
    const bad = []
    for (const v of [null, 1, 'x', [], {}, { floors: {} }, { floors: [] }, { floors: [null] }, { floors: [{ walls: 3 }] }, { floors: [{ walls: [null] }] },
      ...[{ level: undefined }, { stairs: [null] }, { areas: [{ id: 5 }] }, { floorOpenings: [{ id: 5, points: [null] }] }, { walls: [{ id: 1, x1: 0, y1: 0, x2: 1, y2: 0 }] }].map(more => ({ version: 30, floors: [{ ...plain().floors[0], ...more }] }))]) {
      try { gridsnapToOfp(v); bad.push(`read ${JSON.stringify(v)}`) } catch (e) { if (!(e instanceof Refused)) bad.push(`${JSON.stringify(v)}: ${e.message}`) }
    }
    const input = plain(), before = JSON.stringify(input), r = gridsnapToOfp(input)
    if (JSON.stringify(input) !== before) bad.push('the input was changed')
    const { problems } = checkDoc(checks, r.ofp)
    if (problems.length) bad.push(problems.join('; '))
    if (gridsnapToOfp({ template: { doc: plain() } }).ofp.walls.length !== 1) bad.push('a template response is not read')
    return [!bad.length, bad.join('; ') || 'all right']
  })

  test('a door in a wall that is not in the file is left out and reported', () => {
    const gs = plain(); gs.floors[0].doors = [{ id: 7, type: 'door', wallId: 99, t: 0.5, width: 900 }]; gs.floors[0].windows = [{ id: 8, type: 'window', wallId: 99, t: 0.5, width: 900 }]
    const r = gridsnapToOfp(gs)
    return [!r.ofp.openings.length && r.entries.filter(e => e.kind === 'lost' && ['7', '8'].includes(e.elementId)).length === 2, 'both']
  })

  test('a file newer than any tried is read with a warning', () => {
    const at = version => gridsnapToOfp({ ...plain(), version }).warnings
    return [at(NEWEST_VERSION).length === 0 && at(NEWEST_VERSION + 1)[0]?.kind === 'newer-format' && at(NEWEST_VERSION + 1)[0].known === NEWEST_VERSION, `newest ${NEWEST_VERSION}`]
  })

  test('src/ runs in a browser as it is, and gives the same output every time', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), 'src')
    const NOT_THERE = [/\bprocess\b/, /\bBuffer\b/, /\brequire\s*\(/, /\b__(dir|file)name\b/, /\bimport\s*\(/, /\bDate\b/, /\bperformance\b/, /\bset(Timeout|Interval|Immediate)\b/, /Math\.random|getRandomValues|randomUUID/, /\bIntl\b|\btoLocale\w*|\blocaleCompare\b/]
    const problems = text => [...NOT_THERE.filter(re => re.test(text)).map(re => re.source), ...[...text.matchAll(/^\s*(?:import|export)\b[^'"\n]*\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm)].map(m => m[1] ?? m[2]).filter(s => !/^\.\/[\w-]+\.mjs$/.test(s))]
    const bad = []
    for (const planted of ["import { readFileSync } from 'node:fs'", "import x from '../deps.mjs'", 'new Date()', 'process.env.X', 'Math.random()']) if (!problems(planted).length) bad.push(`not caught: ${planted}`)
    const files = readdirSync(src)
    if (files.length < 15) throw new DidNotRun(`only ${files.length} files in src/`)
    for (const f of files) for (const p of problems(readFileSync(join(src, f), 'utf8'))) bad.push(`${f}: ${p}`)
    for (const name of names) if (serialise(ofpToGridsnap(example(name)).gridsnap) !== serialise(ofpToGridsnap(example(name)).gridsnap)) bad.push(`${name}: two runs differ`)
    return [!bad.length, bad.join('; ') || `${files.length} files`]
  })

  const failed = results.filter(x => !x).length
  console.log(`${results.length} tests, ${failed} failed`)
  return failed ? 1 : 0
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (e) {
  console.log(`DID NOT RUN  ${e instanceof DidNotRun ? e.message : e.stack}`)
  process.exitCode = 2
}
