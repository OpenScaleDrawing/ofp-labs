// Kitchen sinks under worktops, made ready for Sweet Home 3D.
//
// An OFP worktop lies over its units and its sinks, whose cut-outs are implied.
// Sweet Home 3D cuts nothing: a sink under a worktop is hidden by it, and a sink
// let into a cabinet has the cabinet's top through its bowl. The catalogue's sink
// is a whole unit with a surface of its own, so here such a sink becomes that: a
// unit from the floor to the worktop's top, standing in a gap in its cabinet, with
// the worktop cut round it. The writer and the comparison (normalise.mjs) both
// start from this.

import { insideRing, worktopPieces } from './geometry.mjs'
import { rectangle } from './ofp.mjs'

const STRIP = 0.1 // a strip of cabinet narrower than this joins the sink unit, m
const THIN = 0.002 // m, what is left that is too thin to be anything
const r4 = v => Math.round(v * 10000) / 10000

// Returns { doc, cuts, partOf, fitted, hidden }: the document with its sinks fitted;
// the rings cut from each worktop, by its id; the cabinet each added piece is part
// of; each fitted sink's plan size, by its id; and the sinks left under a worktop
// that could not be cut.
export function fitSinks (doc) {
  const cuts = new Map(), partOf = new Map(), fitted = new Map(), hidden = []
  let items = [...(doc.items || [])]
  const ids = new Set(['levels', 'walls', 'openings', 'rooms', 'areas', 'items', 'worktops', 'stairs', 'floorOpenings', 'shapes', 'labels', 'dimensions'].flatMap(k => (doc[k] || []).map(e => e.id)))
  const fresh = base => { let i = 2; while (ids.has(`${base}-${i}`)) i++; ids.add(`${base}-${i}`); return `${base}-${i}` }
  const first = doc.levels?.[0]?.id, levelOf = e => e.level ?? first // an element naming no level is on the first

  for (const sink of doc.items || []) {
    if (sink.type !== 'kitchenSink' || sink.host || !sink.position) continue
    const tops = (doc.worktops || []).filter(w => levelOf(w) === levelOf(sink) && overlaps(rectangle(sink.position, sink.width, sink.depth, sink.rotation ?? 0), w.polygon.outer))
    if (!tops.length) continue
    const top = Math.max(...tops.map(w => w.elevation ?? 0.9))
    // The base cabinets on its ground, each in its own frame; it is placed by the
    // one it stands in most. A taller unit beside it is no part of its run.
    const crossed = items.filter(c => (c.type === 'kitchenCabinet' || c.type === 'kitchenIsland') && !c.host && c.position && (c.elevation ?? 0) <= PLINTH && levelOf(c) === levelOf(sink) && (c.elevation ?? 0) + (c.height ?? 0) <= top + 0.05)
      .map(c => ({ c, f: square(sink, c) })).filter(({ c, f }) => f && common(f.along, f.w, c.width) > 0.01 && common(f.across, f.d, c.depth) > 0.01)
      .sort((p, q) => common(q.f.along, q.f.w, q.c.width) - common(p.f.along, p.f.w, p.c.width))

    let unit = { ...sink, height: top }
    delete unit.elevation
    if (crossed.length) {
      const { c: cab, f } = crossed[0], { u, v } = f
      // how far the run goes, its cabinets that line up with this one, the deepest of them
      let W0 = -cab.width / 2, W1 = cab.width / 2, D0 = -cab.depth / 2, D1 = cab.depth / 2
      for (const { c } of crossed.slice(1)) {
        const g = square(c, cab)
        if (g && Math.abs(Math.abs(g.across) + g.d / 2 - cab.depth / 2) < STRIP) { W0 = Math.min(W0, g.along - g.w / 2); W1 = Math.max(W1, g.along + g.w / 2); D0 = Math.min(D0, g.across - g.d / 2); D1 = Math.max(D1, g.across + g.d / 2) }
      }
      const take = (lo, hi, from, to) => { lo = Math.max(from, lo); hi = Math.min(to, hi); return [lo - from < STRIP ? from : lo, to - hi < STRIP ? to : hi] }
      const [a, b] = take(f.along - f.w / 2, f.along + f.w / 2, W0, W1), [g, k] = take(f.across - f.d / 2, f.across + f.d / 2, D0, D1)
      const x = (a + b) / 2, y = (g + k) / 2
      unit = { ...unit, position: [r4(cab.position[0] + u[0] * x + v[0] * y), r4(cab.position[1] + u[1] * x + v[1] * y)], width: r4(f.quarter ? k - g : b - a), depth: r4(f.quarter ? b - a : k - g) }
    }
    const ring = rectangle(unit.position, unit.width, unit.depth, unit.rotation ?? 0)
    const tried = tops.map(w => [w, [...(cuts.get(w.id) ?? []), ring]])
    if (tried.some(([w, t]) => !worktopPieces(w.polygon.outer, t).cut)) { hidden.push(sink.id); continue } // not in line with it: left as it was
    for (const [w, t] of tried) cuts.set(w.id, t)
    fitted.set(sink.id, { width: sink.width, depth: sink.depth })
    const cut = new Map(crossed.map(({ c }) => [c, less(c, unit)]))
    items = items.flatMap(it => {
      if (it.id === sink.id) return [unit]
      const pieces = cut.get(it)
      if (!pieces) return [it]
      return pieces.map((p, i) => {
        const id = i ? fresh(it.id) : it.id
        if (i) partOf.set(id, partOf.get(it.id) ?? it.id)
        return { ...it, ...p, id }
      })
    })
  }
  return { doc: fitted.size ? { ...doc, items } : doc, cuts, partOf, fitted, hidden }
}

const PLINTH = 0.2 // m, the highest a base cabinet stands off the floor
// How much of a cabinet's extent `size`, centred on 0, a span `wide` centred on `at` covers.
const common = (at, wide, size) => Math.min(size / 2, at + wide / 2) - Math.max(-size / 2, at - wide / 2)

// Whether a sink's rectangle lies over a worktop: its centre, or well inside a corner.
function overlaps (ring, outer) {
  const c = [(ring[0][0] + ring[2][0]) / 2, (ring[0][1] + ring[2][1]) / 2]
  return [c, ...ring.map(p => [c[0] + (p[0] - c[0]) * 0.9, c[1] + (p[1] - c[1]) * 0.9])].some(p => insideRing(p, outer))
}

// What is left of a cabinet once the sink unit takes its ground: up to four boxes.
function less (cab, unit) {
  const f = square(unit, cab), { u, v } = f, W = cab.width / 2, D = cab.depth / 2
  const a = Math.max(-W, f.along - f.w / 2), b = Math.min(W, f.along + f.w / 2), g = Math.max(-D, f.across - f.d / 2), k = Math.min(D, f.across + f.d / 2)
  if (b - a < THIN || k - g < THIN) return [cab]
  return [[-W, a, -D, D], [b, W, -D, D], [a, b, -D, g], [a, b, k, D]].filter(([x0, x1, y0, y1]) => x1 - x0 > THIN && y1 - y0 > THIN).map(([x0, x1, y0, y1]) => {
    const x = (x0 + x1) / 2, y = (y0 + y1) / 2
    return { position: [r4(cab.position[0] + u[0] * x + v[0] * y), r4(cab.position[1] + u[1] * x + v[1] * y)], width: r4(x1 - x0), depth: r4(y1 - y0) }
  })
}

// An item in a cabinet's own frame (x along its width, y towards its back), when it
// is square to it: its centre, its size in that frame, and whether it is a quarter
// turn round; else null.
function square (sink, cab) {
  const turn = (((sink.rotation ?? 0) - (cab.rotation ?? 0)) % 90 + 90) % 90
  if (Math.min(turn, 90 - turn) > 0.5) return null
  const a = (cab.rotation ?? 0) * Math.PI / 180, u = [Math.cos(a), -Math.sin(a)], v = [Math.sin(a), Math.cos(a)]
  const dx = sink.position[0] - cab.position[0], dy = sink.position[1] - cab.position[1]
  const along = dx * u[0] + dy * u[1], across = dx * v[0] + dy * v[1]
  const quarter = Math.abs(Math.sin(((sink.rotation ?? 0) - (cab.rotation ?? 0)) * Math.PI / 180)) > 0.5
  return { u, v, along, across, w: quarter ? sink.depth : sink.width, d: quarter ? sink.width : sink.depth, quarter }
}
