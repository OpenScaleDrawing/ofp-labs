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
const EPS = 1e-6
const r4 = v => Math.round(v * 10000) / 10000

// Returns { doc, cuts, partOf, fitted }: the document with its sinks fitted; the
// rings cut from each worktop, by its id; the cabinet each added piece is part of;
// and for each fitted sink the worktop it stands in.
export function fitSinks (doc) {
  const cuts = new Map(), partOf = new Map(), fitted = new Map()
  let items = [...(doc.items || [])]
  const ids = new Set(['levels', 'walls', 'openings', 'rooms', 'areas', 'items', 'worktops', 'stairs', 'floorOpenings', 'shapes', 'labels', 'dimensions'].flatMap(k => (doc[k] || []).map(e => e.id)))
  const fresh = base => { let i = 2; while (ids.has(`${base}-${i}`)) i++; ids.add(`${base}-${i}`); return `${base}-${i}` }

  const first = doc.levels?.[0]?.id, levelOf = e => e.level ?? first // an element naming no level is on the first
  const isCabinet = c => (c.type === 'kitchenCabinet' || c.type === 'kitchenIsland') && !c.host && !c.elevation && c.position

  for (const sink of doc.items || []) {
    if (sink.type !== 'kitchenSink' || sink.host || !sink.position) continue
    const over = (doc.worktops || []).find(w => levelOf(w) === levelOf(sink) && insideRing(sink.position, w.polygon.outer))
    if (!over) continue
    const top = over.elevation ?? 0.9
    // the cabinet it stands in; where it stands across two of a run, the two as one
    const near = items.filter(c => isCabinet(c) && levelOf(c) === levelOf(sink))
    const crossed = near.filter(c => { const f = square(sink, c); return f && Math.abs(f.across) < c.depth / 2 && Math.min(c.width / 2, f.along + f.w / 2) - Math.max(-c.width / 2, f.along - f.w / 2) > 0.01 })
    let cab = crossed[0], gone = cab ? [cab] : []
    for (const c of crossed.slice(1)) {
      const one = joined(cab, c)
      if (one) { cab = one; gone.push(c) }
    }
    if (cab && !frameIn(sink, cab)) { cab = undefined; gone = [] }

    let unit = { ...sink, height: top }
    delete unit.elevation
    let pieces = []
    if (cab) {
      const { u, v, along, across, w, d, quarter } = frameIn(sink, cab)
      // the cabinet's extent, and the sink's within it with narrow strips taken in
      const W = cab.width / 2, D = cab.depth / 2
      const take = (lo, hi, end) => [lo + end < STRIP ? -end : lo, end - hi < STRIP ? end : hi]
      const [a, b] = take(Math.max(-W, along - w / 2), Math.min(W, along + w / 2), W)
      const [f, k] = take(Math.max(-D, across - d / 2), Math.min(D, across + d / 2), D)
      const at = (x, y) => [r4(cab.position[0] + u[0] * x + v[0] * y), r4(cab.position[1] + u[1] * x + v[1] * y)]
      const box = (x0, x1, y0, y1) => ({ position: at((x0 + x1) / 2, (y0 + y1) / 2), width: r4(x1 - x0), depth: r4(y1 - y0) })
      const sizes = box(a, b, f, k)
      unit = { ...unit, position: sizes.position, width: quarter ? sizes.depth : sizes.width, depth: quarter ? sizes.width : sizes.depth }
      pieces = [[-W, a, -D, D], [b, W, -D, D], [a, b, -D, f], [a, b, k, D]].filter(([x0, x1, y0, y1]) => x1 - x0 > EPS && y1 - y0 > EPS).map(p => box(...p))
    }
    const ring = rectangle(unit.position, unit.width, unit.depth, unit.rotation ?? 0)
    const tried = [...(cuts.get(over.id) ?? []), ring]
    if (!worktopPieces(over.polygon.outer, tried).cut) continue // not in line with it: left as it was
    cuts.set(over.id, tried)
    fitted.set(sink.id, over.id)
    items = items.flatMap(it => {
      if (it.id === sink.id) return [unit]
      if (it !== gone[0]) return gone.includes(it) ? [] : [it]
      return pieces.map((p, i) => {
        const id = i ? fresh(cab.id) : cab.id
        if (i) partOf.set(id, partOf.get(cab.id) ?? cab.id)
        return { ...cab, ...p, id }
      })
    })
  }
  return { doc: fitted.size ? { ...doc, items } : doc, cuts, partOf, fitted }
}

// The sink in the cabinet's own frame (x along its width, y towards its back), when
// its centre is within the cabinet and it is square to it; else null.
function frameIn (sink, cab) {
  const f = square(sink, cab)
  return f && Math.abs(f.along) < cab.width / 2 && Math.abs(f.across) < cab.depth / 2 ? f : null
}

// Two cabinets as one when they stand end to end in one line, alike; else null.
function joined (p, q) {
  const f = square(q, p), NEAR = 0.005
  if (!f || p.type !== q.type || (p.rotation ?? 0) !== (q.rotation ?? 0) || Math.abs(p.depth - q.depth) > NEAR || Math.abs((p.height ?? 0) - (q.height ?? 0)) > NEAR) return null
  if (Math.abs(f.across) > NEAR || Math.abs(Math.abs(f.along) - (p.width + q.width) / 2) > NEAR) return null
  const lo = Math.min(-p.width / 2, f.along - q.width / 2), hi = Math.max(p.width / 2, f.along + q.width / 2), mid = (lo + hi) / 2
  return { ...p, position: [r4(p.position[0] + f.u[0] * mid), r4(p.position[1] + f.u[1] * mid)], width: r4(hi - lo) }
}

function square (sink, cab) {
  const turn = (((sink.rotation ?? 0) - (cab.rotation ?? 0)) % 90 + 90) % 90
  if (Math.min(turn, 90 - turn) > 0.5) return null
  const a = (cab.rotation ?? 0) * Math.PI / 180, u = [Math.cos(a), -Math.sin(a)], v = [Math.sin(a), Math.cos(a)]
  const dx = sink.position[0] - cab.position[0], dy = sink.position[1] - cab.position[1]
  const along = dx * u[0] + dy * u[1], across = dx * v[0] + dy * v[1]
  const quarter = Math.abs(Math.sin(((sink.rotation ?? 0) - (cab.rotation ?? 0)) * Math.PI / 180)) > 0.5
  return { u, v, along, across, w: quarter ? sink.depth : sink.width, d: quarter ? sink.width : sink.depth, quarter }
}
