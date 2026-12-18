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
