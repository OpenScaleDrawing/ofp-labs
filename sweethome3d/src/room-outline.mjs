// The outline of an OFP room that stores none (no derived.polygon), found by
// filling a raster of its level from the room's point.
//
// This is an approximation for a proof of concept, not the spec's room
// outline rule: walls are rasterised at full thickness with openings
// ignored, separators as lines, at 1 cm; the fill is 4-connected, and every
// separator and every wall's centre line is drawn as a 4-connected line, so
// that nothing thinner than a cell lets the fill through. The fill's outer boundary is
// simplified (Douglas-Peucker, 1.5 cm). Walls and separators of other levels
// count where the spec shows them on the room's level: where their height
// crosses its cut plane (a double-height wall bounds the rooms of a
// mezzanine). Joins, and holes made by free-standing walls, are not
// considered.

import { levelIndex, wallHeight } from './ofp.mjs'

const CELL = 0.01
const TOLERANCE = 0.015
const MAX_CELLS = 25e6

// Returns { ring } (metres, y up, anticlockwise) or { reason }.
export function roomOutline (room, doc) {
  const levels = levelIndex(doc)
  const levelOf = e => (levels.levels.length ? levels.of(e.level).id : undefined)
  const here = levelOf(room)
  // spec section 13.4: on its own level's plan, or crossing this level's cut plane
  const cut = levels.levels.length ? levels.of(room.level).elevation + (levels.of(room.level).cutHeight ?? 1.2) : 0
  const shown = (e, height) => {
    if (levelOf(e) === here) return true
    if (!levels.levels.length) return false
    const bottom = levels.of(e.level).elevation
    return bottom <= cut && bottom + height > cut
  }
  const quads = [], lines = []
  for (const w of doc.walls || []) {
    if (!shown(w, wallHeight(w, levels))) continue
    const dx = w.end[0] - w.start[0], dy = w.end[1] - w.start[1], L = Math.hypot(dx, dy)
    if (!L) continue
    const left = [-dy / L, dx / L], lw = w.leftWidth ?? 0, rw = w.rightWidth ?? 0
    const at = (p, k) => [p[0] + left[0] * k, p[1] + left[1] * k]
    quads.push([at(w.start, lw), at(w.end, lw), at(w.end, -rw), at(w.start, -rw)])
    // the centre line, inside the body, closes walls thinner than a cell
    lines.push([at(w.start, (lw - rw) / 2), at(w.end, (lw - rw) / 2)])
  }
  for (const s of doc.separators || []) if (shown(s, levels.levels.length ? levels.of(s.level).height : 0)) lines.push([s.start, s.end])
  if (!quads.length && !lines.length) return { reason: 'there are no walls or room separators on its level' }

  const pts = [...quads.flat(), ...lines.flat(), room.point]
  const minX = Math.min(...pts.map(p => p[0])) - 3 * CELL, minY = Math.min(...pts.map(p => p[1])) - 3 * CELL
  const nx = Math.ceil((Math.max(...pts.map(p => p[0])) + 3 * CELL - minX) / CELL)
  const ny = Math.ceil((Math.max(...pts.map(p => p[1])) + 3 * CELL - minY) / CELL)
  if (nx * ny > MAX_CELLS) return { reason: `its level is too large to trace at ${CELL * 100} cm` }
  const grid = new Uint8Array(nx * ny) // 1 barrier, 2 filled
  const idx = (i, j) => j * nx + i

  // cells whose centres lie inside each wall's body
  for (const q of quads) {
    const ys = q.map(p => p[1])
    const j0 = Math.max(0, Math.floor((Math.min(...ys) - minY) / CELL)), j1 = Math.min(ny - 1, Math.ceil((Math.max(...ys) - minY) / CELL))
    for (let j = j0; j <= j1; j++) {
      const y = minY + (j + 0.5) * CELL, xs = []
      for (let k = 0; k < 4; k++) {
        const a = q[k], b = q[(k + 1) % 4]
        if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]))
      }
      if (xs.length < 2) continue
      const i0 = Math.ceil((Math.min(...xs) - minX) / CELL - 0.5), i1 = Math.floor((Math.max(...xs) - minX) / CELL - 0.5)
      for (let i = Math.max(0, i0); i <= Math.min(nx - 1, i1); i++) grid[idx(i, j)] = 1
    }
  }
  // every cell each line passes through, stepping one axis at a time
  for (const [p, q] of lines) {
    let i = Math.floor((p[0] - minX) / CELL), j = Math.floor((p[1] - minY) / CELL)
    const iEnd = Math.floor((q[0] - minX) / CELL), jEnd = Math.floor((q[1] - minY) / CELL)
    const dx = q[0] - p[0], dy = q[1] - p[1]
    const si = Math.sign(dx), sj = Math.sign(dy)
    const tdx = si ? CELL / Math.abs(dx) : Infinity, tdy = sj ? CELL / Math.abs(dy) : Infinity
    let tx = si ? ((si > 0 ? (i + 1) * CELL + minX - p[0] : p[0] - (i * CELL + minX)) / Math.abs(dx)) : Infinity
    let ty = sj ? ((sj > 0 ? (j + 1) * CELL + minY - p[1] : p[1] - (j * CELL + minY)) / Math.abs(dy)) : Infinity
    for (let guard = 0; guard < nx + ny + 2; guard++) {
      if (i >= 0 && i < nx && j >= 0 && j < ny) grid[idx(i, j)] = 1
      if (i === iEnd && j === jEnd) break
      if (tx < ty) { i += si; tx += tdx } else { j += sj; ty += tdy }
    }
  }

  const si = Math.floor((room.point[0] - minX) / CELL), sj = Math.floor((room.point[1] - minY) / CELL)
  if (grid[idx(si, sj)] === 1) return { reason: 'the point that marks it is inside a wall' }
  const queue = new Int32Array(nx * ny)
  let head = 0, tail = 0
  queue[tail++] = idx(si, sj)
  grid[idx(si, sj)] = 2
  while (head < tail) {
    const c = queue[head++], i = c % nx, j = (c - i) / nx
    if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) return { reason: 'the walls around it do not enclose it' }
    for (const n of [c - 1, c + 1, c - nx, c + nx]) {
      if (grid[n] === 0) { grid[n] = 2; queue[tail++] = n }
    }
  }

  return { ring: simplify(trace(grid, nx, ny).map(([i, j]) => [minX + i * CELL, minY + j * CELL]), TOLERANCE) }
}

// The outer boundary of the filled cells, as grid corners, anticlockwise.
function trace (grid, nx, ny) {
  const filled = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && grid[j * nx + i] === 2
  const out = new Map() // "i,j" -> [[di, dj]] edges leaving that corner, region on their left
  const add = (i, j, di, dj) => {
    const k = `${i},${j}`
    if (!out.has(k)) out.set(k, [])
    out.get(k).push([di, dj])
  }
  let start = null
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (!filled(i, j)) continue
      if (!filled(i, j - 1)) { add(i, j, 1, 0); if (!start) start = [i, j, 1, 0] }
      if (!filled(i + 1, j)) add(i + 1, j, 0, 1)
      if (!filled(i, j + 1)) add(i + 1, j + 1, -1, 0)
      if (!filled(i - 1, j)) add(i, j + 1, 0, -1)
    }
  }
  // follow the boundary from its lowest edge; where two edges leave a corner
  // (cells touching only diagonally), turn left, so the outline does not
  // join regions that are not 4-connected there
  const ring = []
  let [i, j, di, dj] = start
  const [i0, j0] = start
  do {
    ring.push([i, j])
    i += di; j += dj
    const options = out.get(`${i},${j}`)
    const left = [-dj, di], straight = [di, dj]
    const pick = options.find(o => o[0] === left[0] && o[1] === left[1]) ?? options.find(o => o[0] === straight[0] && o[1] === straight[1]) ?? options[0]
    ;[di, dj] = pick
  } while (!(i === i0 && j === j0 && di === start[2] && dj === start[3]) && ring.length < nx * ny * 4)
  // drop corners where the boundary runs straight on
  return ring.filter((p, k) => {
    const a = ring[(k - 1 + ring.length) % ring.length], b = ring[(k + 1) % ring.length]
    return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0
  })
}

function simplify (ring, tol) {
  if (ring.length <= 4) return ring
  const dist = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy)
    return L ? Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / L : Math.hypot(p[0] - a[0], p[1] - a[1])
  }
  const dp = pts => {
    let worst = 0, at = 0
    for (let k = 1; k < pts.length - 1; k++) {
      const d = dist(pts[k], pts[0], pts.at(-1))
      if (d > worst) { worst = d; at = k }
    }
    if (worst <= tol) return [pts[0], pts.at(-1)]
    return [...dp(pts.slice(0, at + 1)).slice(0, -1), ...dp(pts.slice(at))]
  }
  // split the closed ring at its first point and the point farthest from it
  let far = 0, best = 0
  ring.forEach((p, k) => {
    const d = Math.hypot(p[0] - ring[0][0], p[1] - ring[0][1])
    if (d > best) { best = d; far = k }
  })
  const a = dp(ring.slice(0, far + 1)), b = dp([...ring.slice(far), ring[0]])
  return [...a.slice(0, -1), ...b.slice(0, -1)]
}
