// Staircases between Gridsnap and OFP.
//
// Gridsnap stores a stair by its footprint: `x, y` is the centre of the
// footprint's bounding box, and `rotation` turns it clockwise on screen. At
// rotation 0 the bottom step is at the large-y end and the stair rises up the
// screen, its first flight on the left; L (`l-right`) and U (`u`) stairs turn
// right, and a mirrored L (`l-left`) turns left with its first flight on the
// right. A spiral turns clockwise on screen going up, from a bottom step
// directly below its centre at rotation 0. `layout.flightRisers` splits `steps` between the flights,
// `layout.winderCount` counts the winder risers, and the flights' runs are
// `layout.flightRunsMm`, or else (risers − 1) × `layout.going`.
//
// A U with `layout.uLayout` `three-flight` runs a middle flight across its
// `flightGap`, with a landing at each end; `flightRunsMm` then holds the outer two.
//
// OFP stores a stair from the centre of its bottom edge (`start`), the
// direction of travel up the first segment (degrees clockwise from north), and
// its segments, bottom to top (spec 17.1). Only right-angle turns are written
// here. OFP has no spiral: a spiral is written as quarter-turn winders round
// its centre, which keeps its hand, start and rise but draws it square.

const rad = d => d * Math.PI / 180
const deg = r => r * 180 / Math.PI
const norm360 = a => ((a % 360) + 360) % 360
const r4 = v => Math.round(v * 10000) / 10000

// Walks an OFP stair's segments from `start` in `direction` and returns the
// quads of its footprint (OFP coordinates, y up), or null for a form this
// module does not handle (a turn that is not 90 degrees).
export function footprint (stair) {
  const a = rad(stair.direction ?? 0)
  let d = [Math.sin(a), Math.cos(a)], r = [Math.cos(a), -Math.sin(a)] // up the stair; its right
  let p = [...stair.start], w = stair.width
  const quads = []
  const quad = (q0, along, wide) => {
    const half = [r[0] * wide / 2, r[1] * wide / 2]
    return [[q0[0] - half[0], q0[1] - half[1]], [q0[0] + half[0], q0[1] + half[1]],
      [q0[0] + half[0] + d[0] * along, q0[1] + half[1] + d[1] * along], [q0[0] - half[0] + d[0] * along, q0[1] - half[1] + d[1] * along]]
  }
  for (const s of stair.segments) {
    const sw = s.width ?? stair.width
    const turning = s.type === 'winder' || (s.type === 'landing' && (s.turn ?? 'none') !== 'none')
    if (!turning) {
      quads.push(quad(p, s.length, sw))
      p = [p[0] + d[0] * s.length, p[1] + d[1] * s.length]
      w = sw
      continue
    }
    if ((s.angle ?? 90) !== 90) return null
    const side = s.turn === 'right' ? 1 : -1
    // Entry edge w wide across the old direction; exit edge sw long along it.
    quads.push(quad(p, sw, w))
    p = [p[0] + side * r[0] * w / 2 + d[0] * sw / 2, p[1] + side * r[1] * w / 2 + d[1] * sw / 2]
    const nd = side === 1 ? r : [-r[0], -r[1]]
    r = side === 1 ? [-d[0], -d[1]] : d
    d = nd
    w = sw
  }
  return quads
}

// The outline round a stair's whole footprint, anticlockwise: what Gridsnap cuts out
// of the floor a stair rises to. Its quads are square to its first flight.
export function wellOf (stair) {
  const local = footprint({ ...stair, start: [0, 0], direction: 0 })
  if (!local) return null
  const near = vs => vs.sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1] > 1e-6)
  const xs = near(local.flat().map(p => p[0])), ys = near(local.flat().map(p => p[1]))
  const full = (i, j) => i >= 0 && j >= 0 && i < xs.length - 1 && j < ys.length - 1 && local.some(q => {
    const b = bbox([q]), x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2
    return x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1
  })
  const next = new Map(), key = (i, j) => `${i} ${j}`
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
    if (!full(i, j)) continue
    if (!full(i, j - 1)) next.set(key(i, j), [i + 1, j])
    if (!full(i + 1, j)) next.set(key(i + 1, j), [i + 1, j + 1])
    if (!full(i, j + 1)) next.set(key(i + 1, j + 1), [i, j + 1])
    if (!full(i - 1, j)) next.set(key(i, j + 1), [i, j])
  }
  const start = [...next.keys()][0], loop = []
  for (let k = start; next.has(k);) { const to = next.get(k); next.delete(k); loop.push(to); k = key(...to) }
  const ring = loop.filter((p, i) => { const a = loop.at(i - 1), b = loop[(i + 1) % loop.length]; return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]) })
  return ring.map(([i, j]) => { const o = turnCW([xs[i], ys[j]], stair.direction ?? 0); return [r4(stair.start[0] + o[0]), r4(stair.start[1] + o[1])] })
}

function bbox (quads) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const q of quads) for (const [x, y] of q) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  return { x0, y0, x1, y1 }
}

// The footprint's bounding-box centre and extent along the first direction,
// for the stair drawn at the origin, direction 0 (so in the stair's own frame).
function localBox (stair) {
  const quads = footprint({ ...stair, start: [0, 0], direction: 0 })
  if (!quads) return null
  const b = bbox(quads)
  return { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, along: b.y1 - b.y0 }
}

// Turns a vector in OFP coordinates clockwise by `a` degrees.
const turnCW = ([x, y], a) => { const c = Math.cos(rad(a)), s = Math.sin(rad(a)); return [x * c + y * s, -x * s + y * c] }

const SHAPES = ['straight', 'l-right', 'l-left', 'u']

// A Gridsnap stair as OFP segments (metres), or { why } when it cannot be.
function segmentsOf (st, report) {
  if (st.shape === 'spiral') return spiralSegments(st, report)
  if (!SHAPES.includes(st.shape)) return { why: `shape ${st.shape} not known` }
  const W = st.width ?? 1000
  const L = st.layout ?? {}
  if (st.shape === 'u' && L.uLayout === 'three-flight') return threeFlightSegments(st, L)
  const winder = st.turn === 'winder'
  const flights = st.shape === 'straight' ? 1 : 2
  const turns = st.shape === 'u' ? 2 : st.shape.startsWith('l-') ? 1 : 0
  const hand = st.shape === 'l-left' ? 'left' : 'right'
  const winders = winder ? (L.winderCount ?? 3 * turns) : 0
  let risers = L.flightRisers
  if (!Array.isArray(risers) || risers.length !== flights) {
    const n = (st.steps ?? 16) - winders
    risers = flights === 1 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)]
    if (flights > 1) report.info(`stair ${st.id}`, `the file does not say how its steps are split; ${risers.join(' + ')} assumed`)
  }
  let runs = L.flightRunsMm
  if (!Array.isArray(runs) || runs.length !== flights) {
    if (flights === 1) runs = [st.length ?? 3600]
    else {
      const going = L.going ?? ((st.length ?? 2600) - W) / Math.max(1, risers[0] - 1)
      runs = risers.map(r => (r - 1) * going)
    }
  }
  const flight = i => ({ type: 'flight', risers: risers[i], length: r4(runs[i] / 1000) })
  const turn = i => winder
    ? { type: 'winder', turn: hand, risers: turns === 2 ? (i === 0 ? Math.ceil(winders / 2) : Math.floor(winders / 2)) : winders }
    : { type: 'landing', turn: hand }
  if (st.flightGap) report.changed(`stair ${st.id}`, `the gap of ${st.flightGap} mm between its flights is lost`)
  if (st.mirror) report.changed(`stair ${st.id}`, `mirrored in Gridsnap; written unmirrored`)
  const segments = turns === 0 ? [flight(0)] : turns === 1 ? [flight(0), turn(0), flight(1)] : [flight(0), turn(0), turn(1), flight(1)]
  return { segments }
}

// A U with a middle flight: up, a landing turning right, across the flight gap,
// a second landing, and back.
function threeFlightSegments (st, L) {
  const risers = L.flightRisers, gap = st.flightGap
  if (!Array.isArray(risers) || risers.length !== 3 || !(gap > 0)) return { why: 'three-flight U with no split of its risers stored' }
  if (st.mirror) return { why: 'mirrored three-flight U (Gridsnap\'s form for it is not yet read)' }
  const runs = L.flightRunsMm?.length === 2 ? L.flightRunsMm : [risers[0], risers[2]].map(n => (n - 1) * (L.going ?? 250))
  const flight = (n, run) => ({ type: 'flight', risers: n, length: r4(run / 1000) })
  return { segments: [flight(risers[0], runs[0]), { type: 'landing', turn: 'right' }, flight(risers[1], gap), { type: 'landing', turn: 'right' }, flight(risers[2], runs[1])] }
}

// A spiral as quarter-turn winders turning right (clockwise on screen), its
// risers spread over them. The round outline, the core and the top landing's
// angle are reported lost; the spiral's own fields go in the extension.
function spiralSegments (st, report) {
  const sweep = st.layout?.spiral?.sweepDeg ?? 360
  if (sweep % 90 !== 0) return { why: `spiral of ${sweep} degrees (only whole quarter turns are written)` }
  if (st.mirror) return { why: 'mirrored spiral (Gridsnap\'s form for it is not yet read)' }
  const n = sweep / 90, steps = st.steps ?? 16
  const segments = Array.from({ length: n }, (_, i) => ({ type: 'winder', turn: 'right', risers: Math.floor(steps / n) + (i < steps % n ? 1 : 0) }))
  report.changed(`stair ${st.id}`, `a spiral, written as ${n} quarter turns of winders round its center, so its outline is square`)
  return { segments, spiral: true }
}

// Gridsnap stair -> OFP stair, or null (reported) when it is not converted.
// `from` and `to` are OFP level ids.
export function stairToOfp (st, { from, to }, report) {
  const seg = segmentsOf(st, report)
  if (seg.why) { report.appOnly(`stair ${st.id}`, `not converted (${seg.why}); kept for Gridsnap only`); return null }
  const width = r4((st.width ?? 1000) / 1000)
  const centre = [st.x / 1000, -st.y / 1000]
  let direction, start
  if (seg.spiral) {
    // Bottom step below the centre, heading west (clockwise on screen) at rotation 0;
    // the winders pivot on the point half a width to the stair's right.
    direction = r4(norm360(270 + deg(st.rotation ?? 0)))
    const off = turnCW([0, -width / 2], norm360(deg(st.rotation ?? 0)))
    start = [r4(centre[0] + off[0]), r4(centre[1] + off[1])]
  } else {
    direction = r4(norm360(deg(st.rotation ?? 0)))
    const local = localBox({ start: [0, 0], direction: 0, width, segments: seg.segments })
    // The stored point is the footprint's centre; the start lies back from it.
    const off = turnCW([local.cx, local.cy], direction)
    start = [r4(centre[0] - off[0]), r4(centre[1] - off[1])]
  }
  const o = { id: String(st.id), from, start, direction, width, segments: seg.segments }
  if (to) o.to = to
  else report.info(`stair ${st.id}`, `no level above it, so its rise is not known`)
  return o
}

// Recognises an OFP stair Gridsnap can hold: { shape, winder, flights, turns }.
function formOf (s) {
  const t = s.segments.map(x => x.type === 'flight' ? 'F' : x.type === 'winder' ? (x.turn === 'right' ? 'W' : 'w')
    : (x.turn ?? 'none') === 'right' ? 'R' : (x.turn ?? 'none') === 'left' ? 'r' : 'S').join('')
  const square = s.segments.every(x => (x.angle ?? 90) === 90 && (x.width ?? s.width) === s.width)
  if (!square) return null
  if (/^W+$/.test(t)) return ['spiral', false]
  return { F: ['straight', false], FRF: ['l-right', false], FWF: ['l-right', true], FrF: ['l-left', false], FwF: ['l-left', true], FRRF: ['u', false], FRFRF: ['u', false], FWWF: ['u', true] }[t] ?? null
}

// A straight flight ending in a flat landing no deeper than a step has its top
// step level with the floor above. Gridsnap's straight stair has no landing, so
// the two become one flight of the same total length. Any longer landing stays,
// and the stair is then not a form Gridsnap holds.
function foldTopStep (s) {
  const [f, top] = s.segments
  if (s.segments.length !== 2 || f.type !== 'flight' || top.type !== 'landing' || (top.turn ?? 'none') !== 'none') return null
  if ((top.width ?? s.width) !== (f.width ?? s.width) || top.length > f.length / Math.max(1, f.risers - 1) + 0.001) return null
  return { ...s, segments: [{ ...f, length: r4(f.length + top.length) }] }
}

// OFP stair -> Gridsnap stair (without id and floor), or { why }.
export function stairToGridsnap (s) {
  if (s.from && typeof s.from === 'object') return { why: 'starts on another staircase\'s landing' }
  const folded = foldTopStep(s)
  if (folded) {
    const r = stairToGridsnap(folded)
    return r.why ? r : { ...r, topStep: true }
  }
  const form = formOf(s)
  if (!form) return { why: 'not a form Gridsnap holds (straight, an L, a U turning right with or without a middle flight, or quarter-turn winders turning right, with square turns)' }
  const [shape, winder] = form
  if (shape === 'spiral') return spiralToGridsnap(s)
  const local = localBox({ ...s, start: [0, 0], direction: 0 })
  const off = turnCW([local.cx, local.cy], s.direction ?? 0)
  const centre = [s.start[0] + off[0], s.start[1] + off[1]]
  const flights = s.segments.filter(x => x.type === 'flight')
  const winders = s.segments.filter(x => x.type === 'winder').reduce((n, x) => n + x.risers, 0)
  const risers = flights.map(f => f.risers)
  const runs = flights.map(f => Math.round(f.length * 1000))
  const middle = flights.length === 3 ? runs.splice(1, 1)[0] : 0
  const last = flights.at(-1)
  const going = last.risers > 1 ? Math.round(last.length * 1000 / (last.risers - 1)) : Math.round(last.length * 1000)
  const layout = { version: 2, countMode: 'manual', going, flightRisers: risers }
  if (middle) { layout.uLayout = 'three-flight'; layout.flightRunsMm = runs }
  if (winder) { layout.winderCount = winders; layout.flightRunsMm = runs }
  const out = {
    type: 'stairs', shape, x: Math.round(centre[0] * 1000), y: Math.round(-centre[1] * 1000),
    rotation: Math.round(rad(s.direction ?? 0) * 1e9) / 1e9, width: Math.round(s.width * 1000),
    length: Math.round(local.along * 1000), steps: risers.reduce((a, b) => a + b, 0) + winders, layout
  }
  if (winder) out.turn = 'winder'
  if (middle) out.flightGap = middle
  return { stair: out }
}

// Quarter-turn winders turning right, all round one point: a Gridsnap spiral
// centred there. A spiral that came from Gridsnap gets its own size, core and
// landing back from the extension.
function spiralToGridsnap (s) {
  const a = s.direction ?? 0
  const r = [Math.cos(rad(a)), -Math.sin(rad(a))] // the stair's right
  const centre = [s.start[0] + r[0] * s.width / 2, s.start[1] + r[1] * s.width / 2]
  const ext = s.extensions?.gridsnap ?? {}
  const sweep = 90 * s.segments.length
  const out = {
    type: 'stairs', shape: 'spiral', x: Math.round(centre[0] * 1000), y: Math.round(-centre[1] * 1000),
    rotation: Math.round(rad(norm360(a - 270)) * 1e9) / 1e9, width: Math.round(s.width * 1000),
    length: ext.length ?? Math.round(s.width * 2000 + 100), steps: s.segments.reduce((n, x) => n + x.risers, 0),
    layout: ext.layout ?? { version: 2, countMode: 'manual', spiral: { version: 1, core: 'column', innerRadius: 50, sweepDeg: sweep } }
  }
  return { stair: out, spiral: !ext.layout }
}
