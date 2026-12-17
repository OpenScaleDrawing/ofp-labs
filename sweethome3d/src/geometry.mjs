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
