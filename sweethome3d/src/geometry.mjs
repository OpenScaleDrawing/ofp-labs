// Small geometry helpers shared by both directions.

export const r4 = x => Math.round(x * 10000) / 10000 + 0
export const r3 = x => Math.round(x * 1000) / 1000 + 0

export function ringArea (ring) {
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length]
    s += p[0] * q[1] - q[0] * p[1]
  }
  return s / 2
}

export function insideRing (pt, ring) {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c
  }
  return c
}

export function bbox (points) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1])
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
}

// A Sweet Home 3D cut-out path (an SVG path in the unit square) made of
// straight segments only: M, L, H, V, Z, absolute or relative. Returns the
// ring of points, or null for anything else (curves, several subpaths).
export function parseStraightPath (d) {
  const tokens = String(d).match(/[MLHVZmlhvz]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)
  if (!tokens || !/^[Mm]$/.test(tokens[0])) return null
  const pts = []
  let i = 0, cmd = null, x = 0, y = 0, closed = false
  const num = () => {
    const v = parseFloat(tokens[i++])
    if (!Number.isFinite(v)) throw new Error('bad number')
    return v
  }
  try {
    while (i < tokens.length) {
      if (/^[A-Za-z]$/.test(tokens[i])) cmd = tokens[i++]
      if (closed) return null
      switch (cmd) {
        case 'M': case 'm':
          if (pts.length) return null
          x = (cmd === 'm' ? x : 0) + num(); y = (cmd === 'm' ? y : 0) + num()
          pts.push([x, y]); cmd = cmd === 'M' ? 'L' : 'l'; break
        case 'L': x = num(); y = num(); pts.push([x, y]); break
        case 'l': x += num(); y += num(); pts.push([x, y]); break
        case 'H': x = num(); pts.push([x, y]); break
        case 'h': x += num(); pts.push([x, y]); break
        case 'V': y = num(); pts.push([x, y]); break
        case 'v': y += num(); pts.push([x, y]); break
        case 'Z': case 'z': closed = true; break
        default: return null
      }
    }
  } catch {
    return null
  }
  const last = pts.at(-1)
  if (pts.length > 1 && Math.abs(last[0] - pts[0][0]) < 1e-9 && Math.abs(last[1] - pts[0][1]) < 1e-9) pts.pop()
  return pts.length >= 3 ? pts : null
}

// Whether a ring crosses or touches itself, which an OFP ring may not: two
// edges that are not neighbours meet, or two neighbours fold back onto each
// other.
export function ringTouchesItself (ring, eps = 1e-9) {
  const n = ring.length
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const within = (a, b, p) => Math.min(a[0], b[0]) - eps <= p[0] && p[0] <= Math.max(a[0], b[0]) + eps && Math.min(a[1], b[1]) - eps <= p[1] && p[1] <= Math.max(a[1], b[1]) + eps
  const meet = (a, b, c, d) => {
    const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b)
    if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true
    return (Math.abs(d1) <= eps && within(a, b, c)) || (Math.abs(d2) <= eps && within(a, b, d)) ||
      (Math.abs(d3) <= eps && within(c, d, a)) || (Math.abs(d4) <= eps && within(c, d, b))
  }
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], c = ring[(i + 2) % n]
    // neighbours folding back: b -> c runs back along a -> b
    if (Math.abs(cross(a, b, c)) <= eps && ((c[0] - b[0]) * (b[0] - a[0]) + (c[1] - b[1]) * (b[1] - a[1])) < 0) return true
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (meet(a, b, ring[j], ring[(j + 1) % n])) return true
    }
  }
  return false
}

// How far out of square, in m, an outline may be and still be made of rectangles:
// one turned on the plan has its corners rounded when it is saved, to the
// millimetre or the centimetre. An outline that is exact is not touched.
const SQUARE = 0.015
const EXACT = 1e-6
// A piece no wider than this, in m, is what rounding leaves, not a worktop.
const SLIVER = 0.005

// The direction of an outline made of rectangles, as an angle from the x axis:
// its longest edge's, which rounding turns least, by quarter turns to the one
// nearest its first edge's.
function squareTo (ring) {
  const angleOf = ([p, q]) => Math.atan2(q[1] - p[1], q[0] - p[0])
  const lengthOf = ([p, q]) => Math.hypot(q[0] - p[0], q[1] - p[1])
  const edges = ring.map((p, i) => [p, ring[(i + 1) % ring.length]])
  const longest = edges.reduce((best, e) => (lengthOf(e) > lengthOf(best) + 1e-9 ? e : best))
  const [first, theta] = [angleOf(edges[0]), angleOf(longest)]
  return theta + (Math.round((first - theta) / (Math.PI / 2)) * Math.PI) / 2
}

// Rings, in the frame the first is square to, with their edges made exactly so:
// corners within `off` of each other along an axis take one value, the first
// ring's where it has one there. Null when an edge is still at an angle.
function squared (rings, off) {
  const snap = k => {
    const to = new Map()
    let group = []
    const close = () => {
      const own = group.filter(g => g.own)
      const from = own.length ? own : group
      for (const g of group) to.set(g.v, (from[0].v + from.at(-1).v) / 2)
    }
    const all = rings.flatMap((ring, i) => ring.map(p => ({ v: p[k], own: i === 0 }))).sort((a, b) => a.v - b.v)
    for (const g of all) {
      if (group.length && g.v - group[0].v > off) { close(); group = [] }
      group.push(g)
    }
    close()
    return to
  }
  const [xs, ys] = [snap(0), snap(1)]
  const out = rings.map(ring => ring.map(([x, y]) => [xs.get(x), ys.get(y)]))
  return out.every(ring => ring.every((p, i) => { const q = ring[(i + 1) % ring.length]; return p[0] === q[0] || p[1] === q[1] })) ? out : null
}

// An outline made of rectangles (an L-shaped worktop): the fewest rectangles
// found by cutting it into strips along the way it is square to and joining those that
// line up, each as { centre, width, depth, rotation } with rotation in degrees,
// clockwise, of its width edge from the x axis. Null when an edge is not in line
// with the rest, or square to it.
export function rectanglesOf (outer, cuts = []) {
  if (!Array.isArray(outer) || outer.length < 4) return null
  const theta = squareTo(outer)
  const c = Math.cos(theta), s = Math.sin(theta)
  const into = ([x, y]) => [x * c + y * s, -x * s + y * c]
  const back = ([x, y]) => [r4(x * c - y * s), r4(x * s + y * c)]
  const turned = [outer.map(into)]
  const exact = squared(turned, EXACT)
  const [ring] = exact ?? squared(turned, SQUARE) ?? []
  if (!ring) return null
  const near = exact ? 1e-3 : SQUARE
  // what is cut out of it, as boxes in the same frame; null when one is not in line with it
  const boxes = cuts.map(c => {
    const q = c.map(into), xs = q.map(p => p[0]), ys = q.map(p => p[1])
    const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    return q.every(p => (Math.min(p[0] - box[0], box[1] - p[0]) < near) && (Math.min(p[1] - box[2], box[3] - p[1]) < near)) ? box : null
  })
  if (boxes.includes(null)) return null
  const lines = k => [...ring, ...boxes.flatMap(b => [[b[0], b[2]], [b[1], b[3]]])].map(p => p[k]).sort((u, v) => u - v).filter((v, i, all) => i === 0 || v - all[i - 1] > EXACT)
  const xs = lines(0), ys = lines(1)
  const filled = (i, j) => {
    const x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2
    return insideRing([x, y], ring) && !boxes.some(b => x > b[0] && x < b[1] && y > b[2] && y < b[3])
  }
  const done = []
  let open = new Map()
  for (let j = 0; j < ys.length - 1; j++) {
    const next = new Map()
    for (let i = 0; i < xs.length - 1; i++) {
      if (!filled(i, j)) continue
      let k = i
      while (k + 1 < xs.length - 1 && filled(k + 1, j)) k++
      const key = `${i}-${k + 1}`
      const rect = open.get(key) ?? { i0: i, i1: k + 1, j0: j }
      rect.j1 = j + 1
      next.set(key, rect)
      i = k
    }
    for (const [key, rect] of open) if (!next.has(key)) done.push(rect)
    open = next
  }
  done.push(...open.values())
  if (!done.length) return boxes.length ? [] : null // cut away whole
  const rotation = r4(((-theta * 180 / Math.PI) % 360 + 360) % 360)
  return done.map(({ i0, i1, j0, j1 }) => ({
    centre: back([(xs[i0] + xs[i1]) / 2, (ys[j0] + ys[j1]) / 2]),
    width: r4(xs[i1] - xs[i0]), depth: r4(ys[j1] - ys[j0]), rotation
  }))
}

// The boxes a worktop is written as: one per rectangle of an outline made of
// rectangles, less any `cuts` in line with it, else one over the rectangle around
// its outline. `cut` says whether the cuts were made; they may leave nothing.
export function worktopPieces (outer, cuts = []) {
  const less = cuts.length ? rectanglesOf(outer, cuts)?.filter(r => r.width > SLIVER && r.depth > SLIVER) : undefined
  if (less) return { rects: less, exact: true, cut: true }
  const rects = rectanglesOf(outer)
  if (rects) return { rects, exact: true }
  const xs = outer.map(p => p[0]), ys = outer.map(p => p[1])
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  return { rects: [{ centre: [(minX + maxX) / 2, (minY + maxY) / 2], width: maxX - minX, depth: maxY - minY, rotation: 0 }], exact: false }
}
