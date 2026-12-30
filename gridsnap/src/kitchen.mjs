// OFP kitchens in Gridsnap's form.
//
// OFP keeps cabinets, worktops, sinks and hobs apart: a run is one cabinet, with
// a sink or hob set into the worktop over it. Gridsnap's kitchen units are whole
// ones, floor to worktop (900 mm unless `height` says otherwise): a sink is a base
// unit with a bowl, a stove of style `hob` a base unit with a hob, each standing in
// a gap in the run. An island holds its sink itself, in `island.units`, and an oven
// in a tall cabinet is one kind, `oven`, the housing included. So a run is cut round
// what stands in it, and each unit takes the run's depth and height.

import { SEAT } from './worktop.mjs'

const rad = d => d * Math.PI / 180
const r4 = v => Math.round(v * 10000) / 10000
const SQUARE = 0.015 // m, how far a corner may be off and still make a rectangle: a turned plan's are rounded
const EPS = 0.001
const MIN_PIECE = 0.15 // a sliver of cabinet narrower than this joins the unit beside it
const TALL = 1.5 // a cabinet higher than this is a housing, not a run under a worktop
const TAP = 0.95 // a sink standing higher than this counts its tap in its height

const IN_RUN = new Set(['kitchenSink', 'stovetop', 'dishwasher', 'oven', 'rangeCooker', 'washingMachine', 'tumbleDryer', 'fridge', 'fridgeFreezer'])
const FITTED = new Set(['kitchenSink', 'stovetop', 'dishwasher']) // those Gridsnap makes whole units of a run
const IN_ISLAND = { kitchenSink: 'sink', dishwasher: 'dishwasher', oven: 'oven' }

const axes = c => { const a = rad(c.rotation ?? 0); return { u: [Math.cos(a), -Math.sin(a)], v: [Math.sin(a), Math.cos(a)] } }
const level = (e, first) => e.level ?? first

// Where the item lies in the cabinet's own frame, when it is square to it:
// { along, across } its centre, `wide` its size along the cabinet; else null.
function frame (it, c) {
  const turn = (((it.rotation ?? 0) - (c.rotation ?? 0)) % 180 + 180) % 180
  const quarter = Math.abs(turn - 90) <= 1
  if (!quarter && Math.min(turn, 180 - turn) > 1) return null
  const { u, v } = axes(c), d = [it.position[0] - c.position[0], it.position[1] - c.position[1]]
  return { along: d[0] * u[0] + d[1] * u[1], across: d[0] * v[0] + d[1] * v[1], wide: quarter ? it.depth : it.width }
}

// The same, when its centre is within the cabinet's outline; otherwise null.
function within (it, c) {
  const f = frame(it, c)
  return f && Math.abs(f.along) < c.width / 2 && Math.abs(f.across) < c.depth / 2 ? f : null
}

const UNITS = new Set(['kitchenCabinet', 'kitchenIsland'])
const PLINTH = 0.2 // m, the highest a unit is raised and still a base unit
const LOW = 0.3 // m, how far below its worktop's top a unit may end and still reach it
const NEAR = 0.005 // m, how far apart neighbours in one run may stand

// Two cabinets as one when they stand end to end in one line, alike; else null.
function joined (p, q) {
  const f = frame(q, p)
  if (!f || (p.rotation ?? 0) !== (q.rotation ?? 0) || Math.abs(p.depth - q.depth) > NEAR || Math.abs((p.height ?? 0) - (q.height ?? 0)) > NEAR) return null
  if (Math.abs(f.across) > NEAR || Math.abs(Math.abs(f.along) - (p.width + q.width) / 2) > NEAR) return null
  const lo = Math.min(-p.width / 2, f.along - q.width / 2), hi = Math.max(p.width / 2, f.along + q.width / 2), { u } = axes(p)
  return { ...p, position: [r4(p.position[0] + u[0] * (lo + hi) / 2), r4(p.position[1] + u[1] * (lo + hi) / 2)], width: r4(hi - lo) }
}

function inside (p, ring) {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}

const SEATING = 0.15 // m, an overhang deep enough to be meant for seating

// The size and place of an island with its worktop, and the side it overhangs for
// seating, in Gridsnap's words: { position, along, width, depth, seat? }, `along`
// being how far the box's centre lies from the units' along their width.
function islandBox (c, worktop, shared, report) {
  const plain = { position: c.position, along: 0, width: c.width, depth: c.depth }
  if (!worktop) return plain
  if (shared) {
    report.changed(`item ${c.id}`, `its worktop covers other units too, so any overhang is lost`)
    return plain
  }
  const { u, v } = axes(c)
  const ring = worktop.polygon.outer.map(p => { const d = [p[0] - c.position[0], p[1] - c.position[1]]; return [d[0] * u[0] + d[1] * u[1], d[0] * v[0] + d[1] * v[1]] })
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1])
  const edgesX = [Math.min(...xs), Math.max(...xs)], edgesY = [Math.min(...ys), Math.max(...ys)]
  const near = (a, b) => Math.abs(a - b) <= SQUARE
  // the ring's own point at each corner of its box, and no point away from the box's edge
  const corners = edgesX.map(x => edgesY.map(y => ring.find(p => near(p[0], x) && near(p[1], y))))
  const square = corners.flat().every(Boolean) && ring.every(p => edgesX.some(x => near(p[0], x)) || edgesY.some(y => near(p[1], y)))
  const mean = (i, ...ps) => ps.reduce((s, p) => s + p[i], 0) / ps.length
  const [x0, x1] = square ? corners.map(c => mean(0, ...c)) : edgesX
  const [y0, y1] = square ? [0, 1].map(i => mean(1, corners[0][i], corners[1][i])) : edgesY
  // Gridsnap's x axis is OFP's turned half round, so its left is the high end of u.
  const past = { left: x1 - c.width / 2, right: -c.width / 2 - x0, back: y1 - c.depth / 2, front: -c.depth / 2 - y0 }
  if (!square || Math.min(...Object.values(past)) < -SQUARE) {
    report.changed(`item ${c.id}`, `its worktop is not a rectangle over it, so any overhang is lost`)
    return plain
  }
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2
  const box = { position: [r4(c.position[0] + u[0] * x + v[0] * y), r4(c.position[1] + u[1] * x + v[1] * y)], along: x, width: r4(x1 - x0), depth: r4(y1 - y0) }
  const [side, by] = Object.entries(past).sort((a, b) => b[1] - a[1])[0]
  if (by < SEATING) return box
  report.changed(`item ${c.id}`, `its worktop's ${Math.round(by * 1000)} mm overhang written as seating at its ${side}, which Gridsnap draws ${SEAT} mm deep`)
  return { ...box, seat: side }
}

// Returns the items as Gridsnap would have them. One that must not take its
// type's usual kind carries `gs`: { kind?, ...properties to add }.
export function fitKitchen (items, worktops, first, report) {
  let mine = items.filter(it => it.vendor !== 'gridsnap' && it.position && it.width && it.depth)
  const over = it => worktops.find(w => level(w, first) === level(it, first) && inside(it.position, w.polygon.outer))
  const topOver = it => { const w = over(it); return w ? w.elevation ?? 0.9 : undefined }
  for (const w of worktops) {
    if (w.extensions?.gridsnap) continue // one made from Gridsnap's own units
    const under = mine.some(it => ['kitchenCabinet', 'kitchenIsland', 'kitchenSink'].includes(it.type) && !(it.elevation && it.type !== 'kitchenSink') && over(it) === w)
    report[under ? 'changed' : 'lost'](`worktop ${w.id}`, under ? 'shown as the worktops of the units under it; its own outline and finish are lost' : 'left out: no unit is under it, and a Gridsnap worktop is part of a unit')
  }
  const out = new Map(items.map(it => [it, [it]]))
  const taken = new Set()
  // What an item made from others here stands for in the output.
  const stands = new Map()
  const put = (it, made) => out.set(stands.get(it) ?? it, made)
  const swap = (gone, it) => {
    stands.set(it, stands.get(gone[0]) ?? gone[0])
    for (const g of gone.slice(1)) put(g, [])
    mine = mine.filter(x => !gone.includes(x)).concat(it)
  }

  // Gridsnap's units stand on the floor: one raised on a plinth is as high with it.
  for (const c of mine.filter(it => UNITS.has(it.type) && it.elevation > 0 && it.elevation <= PLINTH && it.height)) {
    const { elevation, ...rest } = c
    swap([c], { ...rest, height: r4(c.height + elevation) })
    report.changed(`item ${c.id}`, `raised ${Math.round(elevation * 1000)} mm on a plinth; written from the floor`)
  }

  // A hob over a built-under oven is one Gridsnap stove, except in an island, which holds no hob.
  for (const hob of mine.filter(it => it.type === 'stovetop' && it.elevation)) {
    const oven = mine.find(o => o.type === 'oven' && level(o, first) === level(hob, first) && Math.hypot(o.position[0] - hob.position[0], o.position[1] - hob.position[1]) < 0.2 && (o.elevation ?? 0) + (o.height ?? 0.6) <= hob.elevation + 0.05)
    if (!oven || mine.some(c => c.type === 'kitchenIsland' && level(c, first) === level(hob, first) && within(hob, c))) continue
    swap([hob, oven], { ...hob, width: Math.max(hob.width, oven.width), over: oven.id })
    report.changed(`item ${hob.id}`, `written with the oven under it as one Gridsnap stove`)
  }
  // Cabinets a sink, hob or dishwasher stands across are one run.
  for (const it of mine.filter(it => FITTED.has(it.type))) {
    for (let more = true; more;) {
      more = false
      const crossed = mine.filter(c => {
        if (c.type !== 'kitchenCabinet' || c.elevation || level(c, first) !== level(it, first)) return false
        const f = frame(it, c)
        return f && Math.abs(f.across) < c.depth / 2 && Math.min(c.width / 2, f.along + f.wide / 2) - Math.max(-c.width / 2, f.along - f.wide / 2) > 0.01
      })
      for (const p of crossed) for (const q of crossed) {
        const one = !more && p !== q && joined(p, q)
        if (!one) continue
        swap([p, q], one); more = true
        report.changed(`item ${q.id}`, `joined to the unit beside it, as ${it.id} stands across both`)
      }
    }
  }

  for (const c of mine) {
    if (c.type !== 'kitchenCabinet' && c.type !== 'kitchenIsland') continue
    if (c.elevation) continue
    const held = mine.filter(it => IN_RUN.has(it.type) && !taken.has(it) && level(it, first) === level(c, first))
      .map(it => ({ it, ...within(it, c) })).filter(h => h.along !== undefined)

    if (c.type === 'kitchenCabinet' && (c.height ?? 0) > TALL) {
      const oven = held.find(h => h.it.type === 'oven' && h.it.elevation)
      if (!oven) continue
      const { elevation, ...rest } = oven.it
      put(oven.it, [{ ...rest, position: c.position, width: c.width, depth: c.depth, height: c.height, rotation: c.rotation }])
      put(c, []); taken.add(oven.it)
      report.changed(`item ${oven.it.id}`, `written with the tall cabinet round it as Gridsnap's oven housing, which sets the oven's height itself`)
      continue
    }

    const top = topOver(c)
    const height = top !== undefined && top - (c.height ?? top) < LOW && top - (c.height ?? top) > -0.1 ? top : c.height

    if (c.type === 'kitchenIsland') {
      // Gridsnap's island is as big as its worktop, its units short of it on the seating side.
      const box = islandBox(c, over(c), mine.some(o => o !== c && !o.elevation && ['kitchenCabinet', 'kitchenIsland'].includes(o.type) && over(o) && over(o) === over(c)), report)
      const units = []
      for (const { it, along } of held) {
        if (!IN_ISLAND[it.type]) { if (it.type === 'stovetop') report.changed(`item ${it.id}`, `written on top of the island: Gridsnap's islands hold no hob`); continue }
        // Gridsnap measures from the end its own x axis starts at, which is OFP's turned half round.
        units.push({ kind: IN_ISLAND[it.type], pos: Math.round((box.width / 2 - (along - box.along)) * 1000) })
        put(it, []); taken.add(it)
        report.changed(`item ${it.id}`, `written as a unit of the island; its own size and its place across the island are lost`)
      }
      units.sort((a, b) => a.pos - b.pos)
      const island = { ...(box.seat ? { seat: box.seat } : {}), ...(units.length ? { units } : {}) }
      put(c, [{ ...c, height, position: box.position, width: box.width, depth: box.depth, ...(Object.keys(island).length ? { gs: { island } } : {}) }])
      continue
    }

    // Cut the run round what stands in it, from one end to the other.
    const lo = -c.width / 2, hi = c.width / 2
    const cuts = held.map(h => ({ ...h, a: Math.max(lo, h.along - h.wide / 2), b: Math.min(hi, h.along + h.wide / 2) })).sort((p, q) => p.a - q.a)
    if (cuts.some((k, i) => i && k.a < cuts[i - 1].b - EPS)) {
      report.changed(`item ${c.id}`, `the units standing in it overlap, so it is not cut round them`)
      put(c, [{ ...c, height }])
      continue
    }
    const { u } = axes(c)
    const at = s => [r4(c.position[0] + u[0] * s), r4(c.position[1] + u[1] * s)]
    const pieces = []
    let from = lo
    for (const [i, k] of cuts.entries()) {
      const next = cuts[i + 1]?.a ?? hi
      const fitted = FITTED.has(k.it.type)
      if (k.a - from > EPS && k.a - from < MIN_PIECE && fitted) k.a = from
      if (next - k.b > EPS && next - k.b < MIN_PIECE && fitted) k.b = next
      if (k.a - from > EPS) pieces.push([from, k.a])
      from = k.b
      taken.add(k.it)
      if (!fitted) continue
      const { elevation, ...rest } = k.it
      const unit = { ...rest, position: at((k.a + k.b) / 2), width: r4(k.b - k.a), depth: c.depth, height, rotation: c.rotation }
      if (k.it.type === 'stovetop') unit.gs = { stove: { style: k.it.over ? 'hob-oven' : 'hob' } }
      if (k.it.type === 'dishwasher') unit.gs = { kind: 'dishwasher-integrated' }
      put(k.it, [unit])
      report.changed(`item ${k.it.id}`, `written as a whole unit in the run of cabinets, at the run's depth and height`)
    }
    if (hi - from > EPS) pieces.push([from, hi])
    if (cuts.length) report.changed(`item ${c.id}`, `cut round ${cuts.map(k => k.it.id).join(', ')} into ${pieces.length} counter(s)`)
    put(c, pieces.map(([a, b], i) => ({ ...c, id: i ? `${c.id}/${i + 1}` : c.id, position: at((a + b) / 2), width: r4(b - a), height })))
  }

  for (const it of mine) {
    if (taken.has(it)) continue
    if (it.type === 'stovetop' && it.elevation && !mine.some(c => c.type === 'kitchenIsland' && level(c, first) === level(it, first) && within(it, c))) {
      const { elevation, ...rest } = it
      put(it, [{ ...rest, height: elevation, gs: { stove: { style: it.over ? 'hob-oven' : 'hob' } } }])
      report.changed(`item ${it.id}`, `no cabinet under it; written as a whole hob unit on the floor`)
    } else if (it.type === 'kitchenSink' && it.elevation && topOver(it) !== undefined) {
      const { elevation, ...rest } = it
      put(it, [{ ...rest, height: topOver(it) }])
      report.changed(`item ${it.id}`, `no cabinet under it; written as a whole sink unit on the floor`)
    } else if (it.type === 'kitchenSink' && !it.elevation) {
      const top = topOver(it)
      if (top === undefined && (it.height ?? 0) > TAP) {
        const { height, ...rest } = it
        put(it, [rest])
        report.changed(`item ${it.id}`, `height ${height} m counts its tap; left to Gridsnap's own unit height`)
      } else if (top !== undefined) put(it, [{ ...it, height: top }])
    }
  }
  // Gridsnap's `oven` is a tall housing; one standing on the floor no higher than a worktop is a cooker.
  for (const it of mine) {
    if (it.type !== 'oven' || it.elevation || !((it.height ?? Infinity) < TAP)) continue
    put(it, [{ ...it, gs: { kind: 'stove' } }])
    report.changed(`item ${it.id}`, `a floor-standing oven; written as a cooker`)
  }
  return items.flatMap(it => out.get(it))
}
