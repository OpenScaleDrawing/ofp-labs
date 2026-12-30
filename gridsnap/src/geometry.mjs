// Small shared maths. Gridsnap points are {x, y} in whole mm with y down the
// screen; OFP points are [x, y] in metres with y up.

export const r4 = v => Math.round(v * 10000) / 10000
export const r3 = v => Math.round(v * 1000) / 1000

// Gridsnap mm -> OFP point.
export const P = (x, y) => [r4(x / 1000), r4(-y / 1000)]
// OFP point -> Gridsnap mm.
export const G = p => ({ x: Math.round(p[0] * 1000), y: Math.round(-p[1] * 1000) })

export function centroidBBox (pts) {
  let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity
  for (const p of pts) { a = Math.min(a, p.x); b = Math.max(b, p.x); c = Math.min(c, p.y); d = Math.max(d, p.y) }
  return { x: (a + b) / 2, y: (c + d) / 2 }
}

export function inside (pt, pts) {
  let c = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j]
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < (b.x - a.x) * (pt.y - a.y) / (b.y - a.y) + a.x) c = !c
  }
  return c
}

export function shoelace (pts) {
  let s = 0
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a.x * b.y - b.x * a.y }
  return s / 2
}

// Where the line through p with direction d meets the line through q with direction e.
export function lineIntersect (p, d, q, e) {
  const den = d[0] * e[1] - d[1] * e[0]
  if (Math.abs(den) < 1e-12) return null
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den
  return [p[0] + d[0] * t, p[1] + d[1] * t]
}

// Cleans an OFP ring ([x, y] points) to a fixed point: drops consecutive equal
// points (a repeated closing point included), the tip of any spike where the
// outline doubles back on itself, and points in the middle of a straight run.
// Repeats until nothing changes. Exact comparisons, as OFP's ring check makes.
export function cleanRing (ring) {
  let pts = ring.map(p => [...p])
  for (let changed = true; changed && pts.length >= 3;) {
    changed = false
    for (let i = 0; i < pts.length && pts.length >= 3; i++) {
      const n = pts.length
      const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n]
      const equal = b[0] === c[0] && b[1] === c[1]
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
      if (equal || cross === 0) { pts.splice(i, 1); changed = true; i-- }
    }
  }
  return pts
}

// A point inside a Gridsnap outline ({x, y} points): the middle of the widest
// span along a horizontal line, trying the bounding box's middle first, then
// lines nearer its edges. Null if none is found (a degenerate outline).
export function interiorPoint (pts) {
  let y0 = Infinity, y1 = -Infinity
  for (const p of pts) { y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
  for (const f of [0.5, 0.25, 0.75, 0.125, 0.375, 0.625, 0.875]) {
    // Off the whole-mm grid, so the line never passes through a vertex.
    const y = y0 + (y1 - y0) * f + 0.37
    const xs = []
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j]
      if ((a.y > y) !== (b.y > y)) xs.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y))
    }
    xs.sort((p, q) => p - q)
    let best = null
    for (let k = 0; k + 1 < xs.length; k += 2) if (!best || xs[k + 1] - xs[k] > best[1] - best[0]) best = [xs[k], xs[k + 1]]
    if (best && best[1] > best[0]) return { x: Math.round((best[0] + best[1]) / 2), y: Math.round(y) }
  }
  return null
}
