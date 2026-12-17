// Reading an OFP document as geometry: the spec's defaults applied and
// positions resolved, in metres, y up. Used by the OFP -> Sweet Home 3D writer
// and by the normaliser that compares two OFP files, so both see the same
// values.

export const LEVEL_HEIGHT = 2.4 // spec: level height
export const LINE_WIDTH = 0.01 // what we write for a shape with no style.width (Sweet Home 3D's default, 1 cm)

const rad = d => d * Math.PI / 180
const dirVec = deg => [Math.sin(rad(deg)), Math.cos(rad(deg))] // spec section 4.3
const add = (p, v, k = 1) => [p[0] + v[0] * k, p[1] + v[1] * k]
export const mod360 = a => ((a % 360) + 360) % 360

// Levels in elevation order (list order between equal elevations), with defaults.
export function levelsOf (doc) {
  return (doc.levels || []).map((l, i) => ({ l, i }))
    .sort((a, b) => (a.l.elevation ?? 0) - (b.l.elevation ?? 0) || a.i - b.i)
    .map(({ l }, index) => ({ ...l, index, elevation: l.elevation ?? 0, height: l.height ?? LEVEL_HEIGHT }))
}

export function levelIndex (doc) {
  const levels = levelsOf(doc)
  const byId = new Map(levels.map(l => [l.id, l]))
  // an element with no level is on the first (lowest) level, if there are levels
  return { levels, of: id => (id !== undefined && byId.has(id) ? byId.get(id) : levels[0]) }
}

export const wallById = doc => new Map((doc.walls || []).map(w => [w.id, w]))

// The wall's centre line: the reference line moved sideways by
// (leftWidth - rightWidth) / 2 towards the left.
export function wallCentre (w) {
  const dx = w.end[0] - w.start[0], dy = w.end[1] - w.start[1], L = Math.hypot(dx, dy)
  const left = [-dy / L, dx / L]
  const k = ((w.leftWidth ?? 0) - (w.rightWidth ?? 0)) / 2
  return { start: add(w.start, left, k), end: add(w.end, left, k), length: L, dir: [dx / L, dy / L], left, thickness: (w.leftWidth ?? 0) + (w.rightWidth ?? 0) }
}

export function wallHeight (w, levels) {
  return w.height ?? levels.of(w.level)?.height ?? LEVEL_HEIGHT
}

// Distance from the wall's start to the opening's (or hosted item's) centre.
export const alongFromStart = (spec, wallLength) => (spec.anchor === 'end' ? wallLength - spec.position : spec.position)

export function openingHeight (op, wall, levels) {
  if (op.height !== undefined) return op.height
  if (op.kind === 'window') return 1.2
  if (op.kind === 'gate') return Math.min(2.0, wallHeight(wall, levels))
  return 2.0
}
export const openingSill = op => op.sillHeight ?? (op.kind === 'window' ? 0.9 : 0)

// World-space centre of an opening, on its wall's centre line.
export function openingCentre (op, wall) {
  const c = wallCentre(wall)
  return add(c.start, c.dir, alongFromStart(op, c.length))
}

// Heights for items that give none, by type; anything else is 0.8 m.
const ITEM_HEIGHT = {
  bed: 0.5, doubleBed: 0.5, singleBed: 0.5, kingBed: 0.5, cotBed: 0.9, sofa: 0.85, twoSeatSofa: 0.85, armchair: 0.85, ottoman: 0.45,
  diningTable: 0.75, gardenTable: 0.75, coffeeTable: 0.45, sideTable: 0.5, desk: 0.75, diningChair: 0.9, deskChair: 0.9, barStool: 0.75,
  wardrobe: 2.0, cupboard: 1.8, bookcase: 1.8, shelves: 1.8, wallShelf: 0.03, chestOfDrawers: 0.9, bedsideTable: 0.5, sideboard: 0.85, filingCabinet: 1.3,
  kitchenCabinet: 0.9, kitchenIsland: 0.9, kitchenSink: 0.9, wallCabinet: 0.7, fridge: 1.8, fridgeFreezer: 1.8, oven: 0.9, rangeCooker: 0.9,
  stovetop: 0.05, extractorHood: 0.5, dishwasher: 0.85, washingMachine: 0.85, tumbleDryer: 0.85, toilet: 0.8, basin: 0.85, bath: 0.55,
  shower: 2.0, showerTray: 0.1, radiator: 0.6, rug: 0.01, tv: 0.6, tvUnit: 0.5, tvStand: 0.5, plant: 1.0, tree: 4.0, shrub: 1.0,
  floorLamp: 1.6, mirror: 0.8, picture: 0.6, uprightPiano: 1.3
}
export const itemHeight = item => item.height ?? ITEM_HEIGHT[item.type] ?? 0.8
export const itemHeightDefaulted = item => item.height === undefined

// Centre and rotation of an item: its own, or, for a hosted item, the stored
// derived values, else the position its wall gives it.
export function itemPlacement (item, walls) {
  if (!item.host) return { position: item.position, rotation: mod360(item.rotation ?? 0) }
  if (item.derived?.position) return { position: item.derived.position, rotation: mod360(item.derived.rotation ?? 0) }
  const w = walls.get(item.host.wall)
  if (!w) return null
  const dx = w.end[0] - w.start[0], dy = w.end[1] - w.start[1], L = Math.hypot(dx, dy)
  const dir = [dx / L, dy / L], left = [-dir[1], dir[0]]
  const n = item.host.face === 'right' ? [-left[0], -left[1]] : left
  const faceWidth = item.host.face === 'right' ? (w.rightWidth ?? 0) : (w.leftWidth ?? 0)
  const onLine = add(w.start, dir, alongFromStart(item.host, L))
  const position = add(onLine, n, faceWidth + (item.host.distance ?? 0) + item.depth / 2)
  // the item's front faces away from the wall; at rotation 0 the front faces 180 degrees
  const front = Math.atan2(n[0], n[1]) * 180 / Math.PI
  return { position, rotation: mod360(front - 180) }
}

// A shape as points and whether it is closed: ellipses and curves flattened.
export function flattenShape (s) {
  if (s.kind === 'polyline') return { points: s.points, closed: false }
  if (s.kind === 'polygon') return { points: s.outer, closed: true }
  if (s.kind === 'ellipse') {
    const rot = rad(s.rotation ?? 0), c = Math.cos(rot), sn = Math.sin(rot)
    const at = th => {
      const x = s.radiusX * Math.sin(rad(th)), y = s.radiusY * Math.cos(rad(th))
      return [s.center[0] + x * c + y * sn, s.center[1] - x * sn + y * c]
    }
    if (s.startAngle === undefined || s.sweep === undefined) {
      return { points: Array.from({ length: 48 }, (_, i) => at(i * 7.5)), closed: true }
    }
    const n = Math.max(4, Math.ceil(Math.abs(s.sweep) / 7.5))
    return { points: Array.from({ length: n + 1 }, (_, i) => at(s.startAngle + s.sweep * i / n)), closed: false }
  }
  if (s.kind === 'curve') {
    const pts = s.points, segs = s.closed ? pts.length : pts.length - 1
    const out = [pts[0].at]
    for (let k = 0; k < segs; k++) {
      const A = pts[k], B = pts[(k + 1) % pts.length]
      const p0 = A.at, p1 = add(A.at, A.out ?? [0, 0]), p2 = add(B.at, B.in ?? [0, 0]), p3 = B.at
      for (let i = 1; i <= 16; i++) {
        const t = i / 16, u = 1 - t
        out.push([0, 1].map(j => u * u * u * p0[j] + 3 * u * u * t * p1[j] + 3 * u * t * t * p2[j] + t * t * t * p3[j]))
      }
    }
    if (s.closed) out.pop()
    return { points: out, closed: !!s.closed }
  }
  return null
}

// A staircase's footprint. A run of flights and straight landings of one
// width is its own rectangle (straight: true), centred at `centre`, turned by
// the direction of travel. Anything else is the axis-aligned bounding box of
// its walked outline.
export function stairFootprint (st) {
  const r = th => [Math.cos(rad(th)), -Math.sin(rad(th))] // right of travel
  let c = st.start, th = st.direction, w = st.width
  const pts = []
  let straight = true, length = 0
  for (const seg of st.segments || []) {
    const ws = seg.width ?? st.width
    const turn = (seg.type === 'landing' && seg.turn && seg.turn !== 'none') || seg.type === 'winder'
    if (!turn) {
      const len = seg.length ?? 0
      if (ws !== st.width) straight = false
      const u = dirVec(th), rv = r(th)
      pts.push(add(c, rv, -ws / 2), add(c, rv, ws / 2))
      c = add(c, u, len)
      pts.push(add(c, rv, -ws / 2), add(c, rv, ws / 2))
      length += len
      w = ws
      continue
    }
    straight = false
    const a = seg.angle ?? 90, left = seg.turn === 'left'
    const rv = r(th), u = dirVec(th)
    const inner = add(c, rv, left ? -w / 2 : w / 2)
    const other = add(c, rv, left ? w / 2 : -w / 2)
    const th2 = left ? th - a : th + a
    const rv2 = r(th2), u2 = dirVec(th2)
    const exitOther = add(inner, rv2, left ? ws : -ws)
    // point 3: line through `other` along u meets the line through `exitOther` along u2
    const den = u[0] * u2[1] - u[1] * u2[0]
    const t = Math.abs(den) < 1e-12 ? 0 : ((exitOther[0] - other[0]) * u2[1] - (exitOther[1] - other[1]) * u2[0]) / den
    pts.push(inner, other, add(other, u, t), exitOther)
    c = add(inner, rv2, left ? ws / 2 : -ws / 2)
    th = th2
    w = ws
  }
  if (!pts.length) return null
  if (straight) {
    const u = dirVec(st.direction)
    return { straight: true, centre: add(st.start, u, length / 2), width: st.width, depth: length, rotation: mod360(st.direction), ring: rectangle(add(st.start, u, length / 2), st.width, length, st.direction) }
  }
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  return { straight: false, centre: [(minX + maxX) / 2, (minY + maxY) / 2], width: maxX - minX, depth: maxY - minY, rotation: 0, ring: [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]] }
}

// The corners of an item-like box: centre, width (across), depth (front to
// back), turned clockwise by rotation degrees.
export function rectangle (centre, width, depth, rotation) {
  const a = rad(rotation), c = Math.cos(a), s = Math.sin(a)
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
    const x = i * width / 2, y = j * depth / 2
    return [centre[0] + x * c + y * s, centre[1] - x * s + y * c]
  })
}

// The total rise of a staircase, in metres, and the elevation of its base
// above its own level's floor; rise is null when nothing gives it.
export function stairRise (st, levels) {
  const from = typeof st.from === 'string' || st.from === undefined ? levels.of(st.from) : undefined
  const base = st.baseHeight ?? 0
  const start = (from?.elevation ?? 0) + base
  if (st.to !== undefined && levels.of(st.to)) return { rise: levels.of(st.to).elevation - start, base, from }
  if (st.rise !== undefined) return { rise: st.rise, base, from }
  return { rise: null, base, from }
}

// Centre of an element, for a label attached to it (spec section 8.1).
export function elementCentre (doc, id) {
  const walls = wallById(doc)
  for (const list of ['items', 'rooms', 'compasses', 'scaleBars', 'openings', 'walls', 'separators', 'shapes', 'areas', 'floorOpenings', 'images']) {
    const el = (doc[list] || []).find(e => e.id === id)
    if (!el) continue
    if (list === 'items') return itemPlacement(el, walls)?.position ?? null
    if (list === 'rooms') return el.point
    if (list === 'compasses' || list === 'scaleBars' || list === 'images') return el.position
    if (list === 'openings') {
      const w = walls.get(el.wall)
      if (!w) return null
      const L = Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1])
      const k = alongFromStart(el, L) / L
      return [w.start[0] + (w.end[0] - w.start[0]) * k, w.start[1] + (w.end[1] - w.start[1]) * k]
    }
    if (list === 'walls' || list === 'separators') return [(el.start[0] + el.end[0]) / 2, (el.start[1] + el.end[1]) / 2]
    const pts = list === 'shapes' ? flattenShape(el)?.points : el.polygon?.outer
    if (!pts?.length) return null
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
  }
  return null
}

export function labelPosition (doc, label) {
  if (label.position) return label.position
  if (label.derived?.position) return label.derived.position
  const c = label.attachment && elementCentre(doc, label.attachment.element)
  return c ? add(c, label.attachment.offset ?? [0, 0]) : null
}

export function dimensionEnds (doc, d) {
  if (d.from && d.to) return { from: d.from, to: d.to }
  if (d.derived?.from && d.derived?.to) return { from: d.derived.from, to: d.derived.to }
  const w = d.of && [...(doc.walls || []), ...(doc.separators || [])].find(e => e.id === d.of.element)
  if (!w) return null
  const dx = w.end[0] - w.start[0], dy = w.end[1] - w.start[1], L = Math.hypot(dx, dy)
  const left = [-dy / L, dx / L]
  const k = d.of.edge === 'left' ? (w.leftWidth ?? 0) : d.of.edge === 'right' ? -(w.rightWidth ?? 0) : 0
  return { from: add(w.start, left, k), to: add(w.end, left, k) }
}

// A valid XML name for an OFP id (which may start with a digit or hold "$").
export function xmlId (id) {
  let s = String(id).replace(/[^A-Za-z0-9_.-]/g, '_')
  if (!/^[A-Za-z_]/.test(s)) s = `id-${s}`
  return s
}
