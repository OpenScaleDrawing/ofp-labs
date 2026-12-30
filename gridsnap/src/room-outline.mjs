// The outline of an OFP room found from its walls, for a room that has no
// derived.polygon. OFP bounds a room by the walls and separators around its
// point; Gridsnap stores the outline, so the way to Gridsnap has to find it.
//
// Method: per level, rasterise at CELL metres the walls (each a quad of its
// reference line widened by leftWidth and rightWidth; at a corner of two walls,
// cut where their faces meet; at a corner of more, or one too sharp to cut so,
// extended past the meeting point far enough to cover the other wall's width; at
// a T, not extended, since the end already lies on the other wall's line) and the separators (lines two cells wide,
// extended one cell at a connected end). Open walls (balustrades, railings)
// bound rooms too, as OFP says. Openings do not cut the raster. Flood from the room's point: reaching the edge of the level's
// extent plus a margin means the room is open.

import { interiorPoint, lineIntersect } from './geometry.mjs'
import { isRailing } from './railing.mjs'

export const CELL = 0.01
const MARGIN = 0.5
const MAX_CELLS = 1e8 // a level 100 m by 100 m

const WALL = 1, SEPARATOR = 2, RAILING = 3

function connectedEnds (el, all) {
  const ends = new Set()
  for (const c of el.connections ?? []) ends.add(c.at)
  for (const o of all) for (const c of o.connections ?? []) if (c.to === el.id && c.toEnd) ends.add(c.toEnd)
  return ends
}

// Every corner of every wall: wall id -> [[which of its ends, the other wall,
// which of the other's ends]...].
function cornersOf (walls) {
  const byId = new Map(walls.map(x => [x.id, x])), out = new Map(walls.map(x => [x.id, []]))
  for (const w of walls) {
    for (const c of w.connections ?? []) {
      if (!c.toEnd || !byId.has(c.to)) continue
      out.get(w.id).push([c.at, byId.get(c.to), c.toEnd])
      out.get(c.to).push([c.toEnd, w, c.at])
    }
  }
  return out
}

// For each end of wall w joined at a corner (`met`, from cornersOf), how far to extend it past its end:
// the other wall's larger side width, lengthened as the angle between the two
// narrows (capped at four times, for near-parallel walls).
function cornerExtensions (w, met) {
  const ext = { start: 0, end: 0 }
  const dir = x => { const dx = x.end[0] - x.start[0], dy = x.end[1] - x.start[1], L = Math.hypot(dx, dy); return L ? [dx / L, dy / L] : [1, 0] }
  const d = dir(w)
  for (const [at, o] of met) {
    const e = dir(o)
    const sin = Math.abs(d[0] * e[1] - d[1] * e[0])
    const need = Math.max(o.leftWidth ?? 0, o.rightWidth ?? 0) / Math.max(sin, 0.25)
    ext[at] = Math.max(ext[at], need)
  }
  return ext
}

// Where two walls alone meet at a corner, the points where their faces meet:
// { start: [left, right], end: [left, right] }, in the wall's own left and right,
// with null for an end that has no such corner. Lengthening the wall squarely
// instead would push its end into the room on the inside of an angled corner, as
// at a bay window whose walls have all their width on one side.
function cornerCuts (w, corners) {
  const cuts = { start: null, end: null }
  const faces = x => {
    const dx = x.end[0] - x.start[0], dy = x.end[1] - x.start[1], L = Math.hypot(dx, dy)
    if (!L) return null
    const d = [dx / L, dy / L], n = [-d[1], d[0]], l = x.leftWidth ?? 0, r = x.rightWidth ?? 0
    return { d, left: [x.start[0] + n[0] * l, x.start[1] + n[1] * l], right: [x.start[0] - n[0] * r, x.start[1] - n[1] * r] }
  }
  const me = faces(w)
  if (!me) return cuts
  for (const at of ['start', 'end']) {
    const met = corners.filter(c => c[0] === at)
    if (new Set(met.map(([, o]) => o.id)).size !== 1) continue
    const [, o, oAt] = met[0], it = faces(o)
    if (!it) continue
    // End to start, left runs on into left; end to end, left into the other's right.
    const same = at !== oAt
    const cut = [lineIntersect(me.left, me.d, same ? it.left : it.right, it.d), lineIntersect(me.right, me.d, same ? it.right : it.left, it.d)]
    // Walls straight on, or doubling back, or of unequal widths and nearly straight
    // on, have faces that meet far off or nowhere.
    const near = 4 * Math.max(w.leftWidth ?? 0, w.rightWidth ?? 0, o.leftWidth ?? 0, o.rightWidth ?? 0)
    if (cut.every(p => p && Math.hypot(p[0] - w[at][0], p[1] - w[at][1]) <= near + 1e-9)) cuts[at] = cut
  }
  // A wall shorter than its cuts would turn inside out: leave it to be extended.
  const along = p => (p[0] - w.start[0]) * me.d[0] + (p[1] - w.start[1]) * me.d[1], L = along(w.end)
  const [s, e] = [cuts.start?.map(along) ?? [0, 0], cuts.end?.map(along) ?? [L, L]]
  return s[0] < e[0] && s[1] < e[1] ? cuts : { start: null, end: null }
}

// The four corners of a line from a to b widened by `left` and `right` and
// extended by `back` before a and `ahead` after b.
function quad (a, b, left, right, back, ahead) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy)
  if (L === 0) return null
  const d = [dx / L, dy / L], n = [-d[1], d[0]] // n: left, with y up
  const s = [a[0] - d[0] * back, a[1] - d[1] * back], e = [b[0] + d[0] * ahead, b[1] + d[1] * ahead]
  return [
    [s[0] + n[0] * left, s[1] + n[1] * left], [e[0] + n[0] * left, e[1] + n[1] * left],
    [e[0] - n[0] * right, e[1] - n[1] * right], [s[0] - n[0] * right, s[1] - n[1] * right]
  ]
}

const DEFAULT_CUT = 1.2, DEFAULT_LEVEL_HEIGHT = 2.4

// The walls of lower levels that a level's plan shows: those that rise past its
// cut height. A mezzanine stands inside such walls.
export function wallsThrough (ofp, levelId) {
  const levels = ofp.levels ?? [], me = levels.find(l => l.id === levelId)
  if (!me) return []
  const cut = (me.elevation ?? 0) + (me.cutHeight ?? DEFAULT_CUT)
  const below = new Map(levels.filter(l => (l.elevation ?? 0) < (me.elevation ?? 0)).map(l => [l.id, l]))
  return (ofp.walls ?? []).filter(w => {
    const l = below.get(w.level ?? levels[0].id)
    return l && (l.elevation ?? 0) + (w.height ?? l.height ?? DEFAULT_LEVEL_HEIGHT) > cut
  })
}

// Builds the raster for one level: its walls, its separators and the walls that
// rise through it from below, or only those `of` names (`solid`: its walls less
// its railings, which Gridsnap keeps apart from walls).
// Returns null for no walls, and { tooLarge: true } for a level too far across to
// draw. `drawn` keeps what one conversion has drawn, so each is drawn once.
export function rasterise (ofp, levelId, of = ['walls', 'separators', 'through'], drawn) {
  const key = JSON.stringify([levelId ?? null, of])
  if (!drawn) return draw(ofp, levelId, of)
  if (!drawn.has(key)) drawn.set(key, draw(ofp, levelId, of))
  return drawn.get(key)
}

function draw (ofp, levelId, of) {
  const first = ofp.levels?.[0]?.id
  const on = el => (el.level ?? first) === levelId
  const walls = [...(of.includes('walls') ? (ofp.walls ?? []).filter(on) : []), ...(of.includes('solid') ? (ofp.walls ?? []).filter(w => on(w) && !isRailing(w, ofp.openings ?? [])) : []), ...(of.includes('through') ? wallsThrough(ofp, levelId) : [])]
  const seps = of.includes('separators') ? (ofp.separators ?? []).filter(on) : []
  const shapes = []
  const corners = cornersOf(ofp.walls ?? [])
  for (const w of walls) {
    const met = corners.get(w.id), ext = cornerExtensions(w, met)
    const q = quad(w.start, w.end, w.leftWidth ?? 0, w.rightWidth ?? 0, ext.start, ext.end)
    if (!q) continue
    const cut = cornerCuts(w, met)
    if (cut.start) [q[0], q[3]] = cut.start
    if (cut.end) [q[1], q[2]] = cut.end
    shapes.push([q, isRailing(w, ofp.openings ?? []) ? RAILING : WALL])
  }
  for (const s of seps) {
    const ends = connectedEnds(s, [])
    const q = quad(s.start, s.end, CELL, CELL, ends.has('start') ? CELL : 0, ends.has('end') ? CELL : 0)
    if (q) shapes.push([q, SEPARATOR])
  }
  if (!shapes.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [q] of shapes) for (const p of q) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]) }
  const ox = Math.floor((x0 - MARGIN) / CELL) * CELL, oy = Math.floor((y0 - MARGIN) / CELL) * CELL
  const nx = Math.ceil((x1 + MARGIN - ox) / CELL), ny = Math.ceil((y1 + MARGIN - oy) / CELL)
  if (!(nx * ny <= MAX_CELLS)) return { tooLarge: true }
  const cells = new Uint8Array(nx * ny)
  for (const [q, kind] of shapes) {
    const xs = q.map(p => p[0]), ys = q.map(p => p[1])
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - ox) / CELL)), i1 = Math.min(nx - 1, Math.ceil((Math.max(...xs) - ox) / CELL))
    const j0 = Math.max(0, Math.floor((Math.min(...ys) - oy) / CELL)), j1 = Math.min(ny - 1, Math.ceil((Math.max(...ys) - oy) / CELL))
    for (let j = j0; j <= j1; j++) {
      const cy = oy + (j + 0.5) * CELL
      for (let i = i0; i <= i1; i++) {
        const cx = ox + (i + 0.5) * CELL
        if (inConvex(q, cx, cy) && cells[j * nx + i] !== WALL) cells[j * nx + i] = kind
      }
    }
  }
  return { ox, oy, nx, ny, cells }
}

function inConvex (q, x, y) {
  let pos = false, neg = false
  for (let k = 0; k < q.length; k++) {
    const a = q[k], b = q[(k + 1) % q.length]
    const c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])
    if (c > 1e-12) pos = true; else if (c < -1e-12) neg = true
    if (pos && neg) return false
  }
  return true
}

// Floods from a point. Returns { open, filled (Uint8Array, 1 = room),
// count, bySeparator (whether any room cell touches a separator cell) }.
export function flood (raster, point) {
  const { ox, oy, nx, ny, cells } = raster
  const i = Math.floor((point[0] - ox) / CELL), j = Math.floor((point[1] - oy) / CELL)
  const filled = new Uint8Array(nx * ny)
  if (i < 0 || j < 0 || i >= nx || j >= ny) return { open: true, filled, count: 0, bySeparator: false }
  if (cells[j * nx + i]) return { open: true, inWall: true, filled, count: 0, bySeparator: false }
  const queue = raster.queue ??= new Int32Array(nx * ny)
  let head = 0, tail = 0, open = false, bySeparator = false, byRailing = false
  filled[j * nx + i] = 1; queue[tail++] = j * nx + i
  while (head < tail) {
    const k = queue[head++], ci = k % nx, cj = (k - ci) / nx
    if (ci === 0 || cj === 0 || ci === nx - 1 || cj === ny - 1) { open = true; break }
    for (const n of [k - 1, k + 1, k - nx, k + nx]) {
      if (filled[n]) continue
      if (cells[n]) { if (cells[n] === SEPARATOR) bySeparator = true; if (cells[n] === RAILING) byRailing = true; continue }
      filled[n] = 1; queue[tail++] = n
    }
  }
  return { open, filled, count: tail, bySeparator, byRailing }
}

// The outer boundary of the filled cells, as grid-corner indices in order with
// the room on the left (anticlockwise, y up). Inner boundaries (a column inside
// the room) are counted, not returned: a Gridsnap area has no holes.
function trace (raster, filled) {
  const { nx, ny } = raster
  const W = nx + 1
  const out = new Map() // vertex -> list of next vertices
  const edge = (a, b) => { const l = out.get(a); if (l) l.push(b); else out.set(a, [b]) }
  const v = (i, j) => j * W + i
  const F = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && filled[j * nx + i] === 1
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (!F(i, j)) continue
      if (!F(i, j - 1)) edge(v(i, j), v(i + 1, j))
      if (!F(i + 1, j)) edge(v(i + 1, j), v(i + 1, j + 1))
      if (!F(i, j + 1)) edge(v(i + 1, j + 1), v(i, j + 1))
      if (!F(i - 1, j)) edge(v(i, j + 1), v(i, j))
    }
  }
  const xy = k => [k % W, (k - (k % W)) / W]
  const loops = []
  while (out.size) {
    const start = out.keys().next().value
    const loop = [start]
    let prev = start, cur = out.get(start).pop()
    if (!out.get(start).length) out.delete(start)
    while (cur !== start) {
      loop.push(cur)
      const nexts = out.get(cur)
      let k = 0
      if (nexts.length > 1) {
        // A pinch: two cells touching at a corner. Take the left turn, keeping the loops apart.
        const [px, py] = xy(prev), [cx, cy] = xy(cur), din = [cx - px, cy - py]
        k = nexts.findIndex(n => { const [nx2, ny2] = xy(n); return din[0] * (ny2 - cy) - din[1] * (nx2 - cx) > 0 })
        if (k < 0) k = 0
      }
      const next = nexts.splice(k, 1)[0]
      if (!nexts.length) out.delete(cur)
      prev = cur; cur = next
    }
    loops.push(loop.map(xy))
  }
  const area = l => { let s = 0; for (let k = 0; k < l.length; k++) { const a = l[k], b = l[(k + 1) % l.length]; s += a[0] * b[1] - b[0] * a[1] } return s / 2 }
  loops.sort((a, b) => area(b) - area(a))
  return { outer: loops[0], holes: loops.length - 1 }
}

function distToSegment (p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy
  const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}

function simplifyOpen (pts, tol) {
  if (pts.length < 3) return pts
  let worst = 0, at = 0
  for (let k = 1; k < pts.length - 1; k++) { const d = distToSegment(pts[k], pts[0], pts.at(-1)); if (d > worst) { worst = d; at = k } }
  if (worst <= tol) return [pts[0], pts.at(-1)]
  return [...simplifyOpen(pts.slice(0, at + 1), tol).slice(0, -1), ...simplifyOpen(pts.slice(at), tol)]
}

// Douglas-Peucker on a closed ring, split at the vertex farthest from the first.
export function simplifyRing (ring, tol) {
  let far = 0, d = -1
  for (let k = 1; k < ring.length; k++) { const e = Math.hypot(ring[k][0] - ring[0][0], ring[k][1] - ring[0][1]); if (e > d) { d = e; far = k } }
  const a = simplifyOpen(ring.slice(0, far + 1), tol)
  const b = simplifyOpen([...ring.slice(far), ring[0]], tol)
  return [...a.slice(0, -1), ...b.slice(0, -1)]
}

const SIMPLIFY = 0.015

// A separator is drawn as a band a cell either side of its line, so a room
// traced against it stops a cell short. Gridsnap's own areas that adjoin with
// no wall between share their edge exactly, so an edge that runs along a
// separator, within the band plus the simplification tolerance, is moved onto
// the separator's line: both of its ends slide across to it.
function snapToSeparators (ring, seps) {
  if (!seps.length) return ring
  const out = ring.map(p => [...p])
  const n = out.length
  for (const s of seps) {
    const dx = s.end[0] - s.start[0], dy = s.end[1] - s.start[1], L = Math.hypot(dx, dy)
    if (!L) continue
    const u = [dx / L, dy / L], nrm = [-u[1], u[0]]
    const across = p => (p[0] - s.start[0]) * nrm[0] + (p[1] - s.start[1]) * nrm[1]
    const along = p => (p[0] - s.start[0]) * u[0] + (p[1] - s.start[1]) * u[1]
    const near = p => Math.abs(across(p)) <= CELL + SIMPLIFY && along(p) >= -CELL - SIMPLIFY && along(p) <= L + CELL + SIMPLIFY
    const moves = []
    for (let k = 0; k < n; k++) {
      const a = out[k], b = out[(k + 1) % n]
      const ex = b[0] - a[0], ey = b[1] - a[1], el = Math.hypot(ex, ey)
      // Parallel to the separator and close to its line along the whole edge.
      if (!el || Math.abs(ex * u[1] - ey * u[0]) / el > 0.01 || !near(a) || !near(b)) continue
      moves.push(k, (k + 1) % n)
    }
    for (const k of new Set(moves)) { const d = across(out[k]); out[k] = [out[k][0] - nrm[0] * d, out[k][1] - nrm[1] * d] }
  }
  return out
}

// The outline of `room`: { open: true } when its walls do not close around its
// point (inWall: true when the point lies in a wall or separator), else { open: false, polygon: [[x, y]...] (anticlockwise), area,
// bySeparator, ownWalls (whether the walls of its own level alone enclose it), holes }.
export function roomOutline (ofp, room, drawn) {
  const level = room.level ?? ofp.levels?.[0]?.id
  const raster = rasterise(ofp, level, undefined, drawn)
  if (!raster) return { open: true }
  if (raster.tooLarge) return { open: true, tooLarge: true }
  const f = flood(raster, room.point)
  if (f.open) return { open: true, inWall: !!f.inWall }
  const { outer, holes } = trace(raster, f.filled)
  const traced = simplifyRing(outer.map(([i, j]) => [raster.ox + i * CELL, raster.oy + j * CELL]), SIMPLIFY)
  const first = ofp.levels?.[0]?.id
  const seps = (ofp.separators ?? []).filter(s => (s.level ?? first) === level)
  const ring = snapToSeparators(traced, seps)
    .map(([x, y]) => [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000])
  return { open: false, polygon: ring, area: f.count * CELL * CELL, bySeparator: f.bySeparator, byRailing: f.byRailing, ownWalls: enclosedByOwnWalls(ofp, level, room.point, drawn), holes }
}

function enclosedByOwnWalls (ofp, level, point, drawn) {
  const raster = rasterise(ofp, level, ['solid'], drawn)
  return !!raster && !raster.tooLarge && !flood(raster, point).open
}

const insideRing = (p, r) => {
  let c = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c
  return c
}

// A point inside a ring in metres (interiorPoint works in Gridsnap's whole mm).
function pointIn (ring) {
  const p = interiorPoint(ring.map(([x, y]) => ({ x: x * 1000, y: y * 1000 })))
  return p && [p.x / 1000, p.y / 1000]
}

// The floor a level needs drawn. Gridsnap lays a storey's floor inside the closed
// loops of its own walls; a level with a room they do not enclose, such as a
// mezzanine inside the walls of the level below, would have none there. Nor would
// an area outside the walls of an upper level, such as a balcony: OFP's floor lies
// under a level's areas as well as its rooms (spec section 21.2). Returns
// null when its own walls enclose them all, else { polygons, walls, bare }: the
// floors to draw, whether the storey's wall loops need theirs too, and the rooms
// left with no floor.
export function drawnFloor (ofp, levelId, drawn) {
  const first = ofp.levels?.[0]?.id
  const rooms = (ofp.rooms ?? []).filter(r => (r.level ?? first) === levelId && r.point)
  const me = ofp.levels?.find(l => l.id === levelId)
  // A level that states its floor's outer edge has exactly that floor.
  if (me?.footprint) return { polygons: [me.footprint], bare: [], walls: false }
  const out = rooms.filter(r => !enclosedByOwnWalls(ofp, levelId, r.point, drawn))
  const lowest = Math.min(...(ofp.levels ?? []).map(l => l.elevation ?? 0))
  const outside = !me || (me.elevation ?? 0) <= lowest ? [] : (ofp.areas ?? []).filter(a => {
    if ((a.level ?? first) !== levelId || !a.polygon?.outer) return false
    const p = pointIn(a.polygon.outer)
    return p && !enclosedByOwnWalls(ofp, levelId, p, drawn)
  })
  if (!out.length && !outside.length) return null
  const polygons = [], bare = []
  const through = rasterise(ofp, levelId, ['through'], drawn)
  for (const r of out) {
    if (polygons.some(p => insideRing(r.point, p))) continue
    const f = through && !through.tooLarge && flood(through, r.point)
    if (f && !f.open) {
      const { outer } = trace(through, f.filled)
      polygons.push(simplifyRing(outer.map(([i, j]) => [through.ox + i * CELL, through.oy + j * CELL]), SIMPLIFY).map(p => p.map(v => Math.round(v * 10000) / 10000)))
      continue
    }
    const o = roomOutline(ofp, r, drawn)
    const stored = r.derived?.polygon?.outer
    if (!o.open) polygons.push(o.polygon); else if (stored) polygons.push(stored); else bare.push(r.id)
  }
  for (const a of outside) {
    const p = pointIn(a.polygon.outer)
    if (!polygons.some(q => insideRing(p, q))) polygons.push(a.polygon.outer)
  }
  return { polygons, bare, walls: rooms.some(r => !out.includes(r) && !polygons.some(p => insideRing(r.point, p))) }
}
