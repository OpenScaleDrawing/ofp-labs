// Sweet Home 3D Home.xml -> OpenFloorPlan 0.0.1.
//
// convert(xmlText) returns { ofp, notes, entries, complete, warnings }: the
// OFP document, a list of what was approximated or left out, and the same
// as report entries (see src/entries.mjs). Throws if the text has no <home>
// root.
//
// Units and frames: Sweet Home 3D works in centimetres with y down the
// screen and angles in radians clockwise on screen; OFP in metres with y up
// and angles in degrees clockwise. Points are [x / 100, -y / 100]; angles
// keep their sense. Round walls become chains of straight walls (OFP 0.0.1
// has no curved walls). Whatever OFP has no place for is kept per element in
// extensions.sweethome3d.

import { parseXml, children as kids } from './xml.mjs'
import { r3, r4, ringArea, insideRing, parseStraightPath, ringTouchesItself } from './geometry.mjs'
import { entryOf, appOnlyEntries } from './entries.mjs'

export const GENERATOR = 'ofp-labs sweethome3d proof of concept'

// The OFP file's text, as the command line writes it: one-space indent and a
// final newline, so a page and the command line give the same bytes.
export const serialiseOfp = ofp => JSON.stringify(ofp, null, 1) + '\n'

const f = (v, d) => (v === undefined ? d : parseFloat(v))
const P = (x, y) => [r4(x / 100), r4(-y / 100)]
const deg = rad => {
  let d = r3((rad * 180 / Math.PI) % 360)
  if (d < 0) d = r3(d + 360)
  return d === 360 ? 0 : d
}
const color = argb => (argb && argb.length >= 6 ? '#' + argb.slice(-6).toLowerCase() : undefined)
const ext = o => {
  const e = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))
  return Object.keys(e).length ? { sweethome3d: e } : undefined
}

// Keywords of a catalogue piece's readable id (and, in the catalogue, its
// tags) -> OFP item type, first match wins. Never the name a file gives a
// piece, which anyone can type: an item is typed only by what its catalogue
// piece says it is. Lights other than lamps (pendant, ceiling, wall lights, spotlights) have no
// OFP type, so they stay "other"; a table, desk or night lamp is a floorLamp,
// the only light OFP 0.0.1 has.
const TYPE = [
  [/floor (lamp|uplight)/i, 'floorLamp'],
  [/pendant|ceiling|hanging lamp|wall (lamp|light)|uplight|spotlight|light source|outdoor light/i, 'other'],
  [/lamp/i, 'floorLamp'], [/nightstand/i, 'bedsideTable'], [/ottoman|pouf/i, 'ottoman'], [/bush|shrub|hedge/i, 'shrub'],
  [/bar (chair|stool)|stool/i, 'barStool'], [/hanging cabinet|upper cabinet|wall cabinet/i, 'wallCabinet'],
  [/cooktop|hob\b|stovetop/i, 'stovetop'], [/cooker|stove|\brange\b(?! ?hood)/i, 'rangeCooker'], [/wall shelf/i, 'wallShelf'], [/tv (unit|stand)|tv bench/i, 'tvUnit'], [/flat tv/i, 'tvStand'],
  [/double ?bed|bed ?140|bed ?160|bed140|bed160/i, 'doubleBed'], [/bunk|bed ?90|bed90|single bed/i, 'singleBed'], [/crib|cot/i, 'cotBed'], [/\bbed\b|bed$/i, 'bed'],
  [/bedside|night ?table/i, 'bedsideTable'], [/wardrobe|closet/i, 'wardrobe'], [/chest|drawers|dresser/i, 'chestOfDrawers'],
  [/bookcase|bookshelf/i, 'bookcase'], [/shelf|shelves/i, 'shelves'], [/armchair/i, 'armchair'], [/sofa|couch|settee/i, 'sofa'],
  [/office chair|desk chair/i, 'deskChair'], [/stool/i, 'barStool'], [/chair/i, 'diningChair'], [/coffee ?table|low table/i, 'coffeeTable'],
  [/desk/i, 'desk'], [/round table|square table|rectangular table|dining ?table|kitchen table|\btable\b/i, 'diningTable'],
  [/sink/i, 'kitchenSink'], [/washbasin|basin|lavabo/i, 'basin'], [/bath(tub)?\b|bathtub/i, 'bath'], [/shower/i, 'shower'],
  [/toilet|wc\b/i, 'toilet'], [/dishwasher/i, 'dishwasher'], [/washing|washer/i, 'washingMachine'], [/dryer/i, 'tumbleDryer'],
  [/fridge|refrigerator/i, 'fridge'], [/oven/i, 'oven'], [/hood/i, 'extractorHood'],
  [/upper cabinet|wall cabinet/i, 'wallCabinet'], [/cabinet|kitchen/i, 'kitchenCabinet'], [/radiator/i, 'radiator'],
  [/\btv\b|television/i, 'tv'], [/piano/i, 'uprightPiano'], [/plant|flower/i, 'plant'], [/tree/i, 'tree'], [/rug|carpet/i, 'rug'],
  [/mirror/i, 'mirror'], [/picture|frame|painting/i, 'picture'], [/sideboard|buffet/i, 'sideboard']
]
const match = text => TYPE.find(([re]) => re.test(text))?.[1] ?? 'other'
// Only eTeks's catalogue ids are words ("eTeks#bed140x190"); newer ones are
// random letters, which would match keywords by chance.
export const readableId = catalogId => (/^eTeks#/.test(catalogId ?? '') ? catalogId.slice(6).replace(/([a-z])([A-Z])/g, '$1 $2') : '')
// The readable id decides; then a catalogue piece's tags (the catalogue
// check has them; a saved file does not), since tags list neighbouring things
// too (a frame is tagged Mirror).
export const itemType = ({ catalogId, tags } = {}) => {
  for (const text of [readableId(catalogId), tags]) {
    const t = text ? match(text) : 'other'
    if (t !== 'other') return t
  }
  return 'other'
}

const UNIT_SQUARE = 'M0,0 v1 h1 v-1 z'
const FLOOR_TOLERANCE = 2 // cm: a hole starting this close to the floor starts at it
const DASH = { SOLID: 'solid', DOT: 'dotted', DASH: 'dashed', DASH_DOT: 'dashDot', DASH_DOT_DOT: 'dashDotDot' }

function interiorPoint (ring) {
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1])
  const c = [xs.reduce((s, v) => s + v) / xs.length, ys.reduce((s, v) => s + v) / ys.length]
  if (insideRing(c, ring)) return c
  // the midpoint of the widest inside span on a few horizontal lines
  for (const fy of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
    const y = Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * fy
    const cuts = []
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j]
      if ((yi > y) !== (yj > y)) cuts.push(xi + (xj - xi) * (y - yi) / (yj - yi))
    }
    cuts.sort((p, q) => p - q)
    let best
    for (let k = 0; k + 1 < cuts.length; k += 2) if (!best || cuts[k + 1] - cuts[k] > best[1] - best[0]) best = [cuts[k], cuts[k + 1]]
    if (best) return [(best[0] + best[1]) / 2, y]
  }
  return c
}

// by its catalogue piece, not its name
const isRailing = el => el.name === 'pieceOfFurniture' && /railing|balustrade|banister/i.test(readableId(el.attrs.catalogId))

// A group of railings end to end along one line: one railing piece over the
// whole run, named and identified as the group. Otherwise undefined.
function railingRun (g) {
  const parts = g.children.filter(c => c.name !== 'property' && c.name !== 'textStyle')
  if (parts.length < 2 || !parts.every(isRailing)) return undefined
  const a0 = f(parts[0].attrs.angle, 0)
  const same = (p, q) => Math.abs(p - q) < 0.01
  if (!parts.every(p => same(f(p.attrs.angle, 0), a0) && same(f(p.attrs.depth), f(parts[0].attrs.depth)) && same(f(p.attrs.height), f(parts[0].attrs.height)) && same(f(p.attrs.elevation, 0), f(parts[0].attrs.elevation, 0)))) return undefined
  const ux = Math.cos(a0), uy = Math.sin(a0)
  const spans = parts.map(p => {
    const t = f(p.attrs.x) * ux + f(p.attrs.y) * uy, half = f(p.attrs.width) / 2
    return { p, from: t - half, to: t + half, off: -f(p.attrs.x) * uy + f(p.attrs.y) * ux }
  }).sort((p, q) => p.from - q.from)
  for (let i = 1; i < spans.length; i++) if (!same(spans[i].from, spans[i - 1].to) || !same(spans[i].off, spans[0].off)) return undefined
  const from = spans[0].from, to = spans.at(-1).to, mid = (from + to) / 2, off = spans[0].off
  const attrs = { ...parts[0].attrs, id: g.attrs.id, name: g.attrs.name, x: String(mid * ux - off * uy), y: String(mid * uy + off * ux), width: String(to - from) }
  if (g.attrs.level !== undefined) attrs.level = g.attrs.level
  return { name: 'pieceOfFurniture', attrs, children: [] }
}

// A group of staircases and plain boxes (flights and landings), one of them
// cutting the floor above: one staircase piece over the box round them all
// (turned with them if they all face one way), carrying that cut-out in its
// own frame. Otherwise undefined.
function stairGroup (g) {
  const parts = g.children.filter(c => c.name !== 'property' && c.name !== 'textStyle')
  if (parts.length < 2 || !parts.every(p => p.name === 'pieceOfFurniture' && /staircase|box/i.test(readableId(p.attrs.catalogId)))) return undefined
  const cutters = parts.filter(p => p.attrs.staircaseCutOutShape)
  if (cutters.length !== 1) return undefined
  const angles = parts.map(p => f(p.attrs.angle, 0))
  const th = angles.every(a => Math.abs(a - angles[0]) < 1e-6) ? angles[0] : 0
  const c = Math.cos(th), s = Math.sin(th)
  const local = ([x, y]) => [x * c + y * s, -x * s + y * c] // into the frame turned by th
  const world = ([u, v]) => [u * c - v * s, u * s + v * c]
  const cornersOf = p => {
    const x = f(p.attrs.x), y = f(p.attrs.y), w = f(p.attrs.width), d = f(p.attrs.depth), a = f(p.attrs.angle, 0)
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [x + i * w / 2 * Math.cos(a) - j * d / 2 * Math.sin(a), y + i * w / 2 * Math.sin(a) + j * d / 2 * Math.cos(a)])
  }
  const pts = parts.flatMap(cornersOf).map(local)
  const u0 = Math.min(...pts.map(p => p[0])), u1 = Math.max(...pts.map(p => p[0])), v0 = Math.min(...pts.map(p => p[1])), v1 = Math.max(...pts.map(p => p[1]))
  const ring = parseStraightPath(cutters[0].attrs.staircaseCutOutShape)
  if (!ring) return undefined
  // the cutter's cut-out in world coordinates, then in the whole box's unit square
  const k = cutters[0].attrs, kx = f(k.x), ky = f(k.y), kw = f(k.width), kd = f(k.depth), ka = f(k.angle, 0)
  const cut = ring.map(([u, v]) => {
    const lx = ((k.modelMirrored === 'true' ? 1 - u : u) - 0.5) * kw, ly = (v - 0.5) * kd
    const [lu, lv] = local([kx + lx * Math.cos(ka) - ly * Math.sin(ka), ky + lx * Math.sin(ka) + ly * Math.cos(ka)])
    return [(lu - u0) / (u1 - u0), (lv - v0) / (v1 - v0)]
  })
  const r7 = x => Math.round(x * 1e7) / 1e7
  const bottom = Math.min(...parts.map(p => f(p.attrs.elevation, 0))), top = Math.max(...parts.map(p => f(p.attrs.elevation, 0) + f(p.attrs.height)))
  const [x, y] = world([(u0 + u1) / 2, (v0 + v1) / 2])
  const attrs = {
    id: g.attrs.id, name: g.attrs.name, level: g.attrs.level ?? parts[0].attrs.level, x: String(x), y: String(y), angle: th ? String(th) : undefined,
    width: String(u1 - u0), depth: String(v1 - v0), elevation: String(bottom), height: String(top - bottom), color: k.color,
    staircaseCutOutShape: 'M' + cut.map(([u, v]) => `${r7(u)},${r7(v)}`).join(' L') + ' z'
  }
  return { name: 'pieceOfFurniture', attrs: Object.fromEntries(Object.entries(attrs).filter(([, v]) => v !== undefined)), children: [] }
}

// Two doors of one leaf each, side by side in one line, facing the same way:
// one door of two leaves over both holes, named and identified as the group,
// its leaves in the group's order. Otherwise undefined.
function doorPair (g) {
  const parts = g.children.filter(c => c.name !== 'property' && c.name !== 'textStyle')
  if (parts.length !== 2 || !parts.every(p => p.name === 'doorOrWindow' && kids(p, 'sash').length === 1)) return undefined
  const [a, b] = parts.map(p => p.attrs)
  const same = (p, q) => Math.abs(p - q) < 0.01
  const th = f(a.angle, 0)
  if (!same(f(b.angle, 0), th) || !['elevation', 'height', 'depth'].every(k => same(f(a[k], 0), f(b[k], 0)))) return undefined
  const ux = Math.cos(th), uy = Math.sin(th)
  const spans = parts.map(p => {
    const q = p.attrs, w = f(q.width), mir = q.modelMirrored === 'true' ? -1 : 1
    const t = f(q.x) * ux + f(q.y) * uy, ww = f(q.wallWidth, 1), wl = f(q.wallLeft, 0)
    const hole = t + mir * (wl + ww / 2 - 0.5) * w
    return { p, t, w, mir, from: t - w / 2, to: t + w / 2, holeFrom: hole - ww * w / 2, holeTo: hole + ww * w / 2, off: -f(q.x) * uy + f(q.y) * ux }
  })
  if (!same(spans[0].off, spans[1].off)) return undefined
  const [lo, hi] = [...spans].sort((p, q) => p.holeFrom - q.holeFrom)
  if (Math.abs(lo.holeTo - hi.holeFrom) > 0.5) return undefined // the holes meet
  const from = Math.min(lo.from, hi.from), to = Math.max(lo.to, hi.to), W = to - from, mid = (from + to) / 2, off = spans[0].off
  const r7 = x => String(Math.round(x * 1e7) / 1e7)
  // each leaf as an unmirrored sash of the whole
  const sashes = spans.map(({ p, t, w, mir }) => {
    const sa = kids(p, 'sash')[0].attrs
    const hinge = t + (mir === 1 ? f(sa.xAxis) - 0.5 : 0.5 - f(sa.xAxis)) * w
    const turn = v => (mir === 1 ? f(v) : Math.PI - f(v))
    return { name: 'sash', attrs: { ...sa, xAxis: r7((hinge - from) / W), width: r7(f(sa.width) * w / W), startAngle: r7(turn(sa.startAngle)), endAngle: r7(turn(sa.endAngle)) }, children: [] }
  })
  const attrs = { ...a, id: g.attrs.id, x: r7(mid * ux - off * uy), y: r7(mid * uy + off * ux), width: r7(W), wallLeft: r7((lo.holeFrom - from) / W), wallWidth: r7((hi.holeTo - lo.holeFrom) / W) }
  delete attrs.modelMirrored
  if (g.attrs.level !== undefined) attrs.level = g.attrs.level
  return { name: 'doorOrWindow', attrs, children: sashes }
}

export function convert (xmlText) {
  const home = parseXml(xmlText).children.find(c => c.name === 'home')
  if (!home) throw new Error('no <home> root element')

  const notes = [], entries = []
  // kind: 'lost', 'changed' or 'info'; id null for the file as a whole
  const note = (kind, id, text) => {
    notes.push(text)
    entries.push(entryOf(kind, id, text))
  }
  const used = new Set()
  const uid = base => {
    const clean = String(base).replace(/[^A-Za-z0-9_$.-]/g, '_') || 'e'
    let id = clean, i = 1
    while (used.has(id)) id = `${clean}-${i++}`
    used.add(id)
    return id
  }

  const author = kids(home, 'property').find(p => p.attrs.name === 'Author')?.attrs.value
  const ofp = { openfloorplan: '0.0.1', metadata: { name: home.attrs.name?.replace(/\.sh3d$/, ''), author, generator: { tool: GENERATOR } } }
  const homeWallHeight = f(home.attrs.wallHeight, 250)

  // ---- levels ----
  const levelEls = kids(home, 'level')
  const levelMap = {}
  if (levelEls.length) {
    const sorted = levelEls.map((l, i) => ({ l, i })).sort((a, b) =>
      f(a.l.attrs.elevation) - f(b.l.attrs.elevation) || f(a.l.attrs.elevationIndex, -1) - f(b.l.attrs.elevationIndex, -1) || a.i - b.i)
    ofp.levels = sorted.map(({ l }) => {
      const id = uid(l.attrs.id)
      levelMap[l.attrs.id] = id
      return {
        id, name: l.attrs.name, elevation: r4(f(l.attrs.elevation) / 100), height: r4(f(l.attrs.height) / 100),
        extensions: ext({ floorThickness: f(l.attrs.floorThickness), elevationIndex: f(l.attrs.elevationIndex), visible: l.attrs.visible, viewable: l.attrs.viewable })
      }
    })
  }
  const lvl = level => (level ? levelMap[level] : undefined)
  const levelOf = id => levelEls.find(l => l.attrs.id === id)

  // ---- walls (round walls as chains of straight walls) ----
  ofp.walls = []
  const wallInfo = {} // Sweet Home 3D id -> { segs: [{ ofpId, a, b (cm), t, wall }], el }
  const wallEls = kids(home, 'wall')
  for (const w of wallEls) {
    const a = w.attrs, t = f(a.thickness)
    const xs = f(a.xStart), ys = f(a.yStart), xe = f(a.xEnd), ye = f(a.yEnd)
    const h = a.height !== undefined ? f(a.height) : homeWallHeight
    const he = a.heightAtEnd !== undefined ? f(a.heightAtEnd) : undefined
    const height = r4(Math.max(h, he ?? h) / 100)
    const finish = c => (color(c) ? { color: color(c) } : undefined)
    const common = { level: lvl(a.level), leftWidth: r4(t / 200), rightWidth: r4(t / 200), height, leftFinish: finish(a.leftSideColor), rightFinish: finish(a.rightSideColor) }
    const extra = {
      id: a.id, heightAtStart: a.heightAtEnd !== undefined ? h : undefined, heightAtEnd: he, arcExtent: a.arcExtent !== undefined ? f(a.arcExtent) : undefined,
      pattern: a.pattern, topColor: a.topColor, baseboards: kids(w, 'baseboard').length || undefined
    }
    const wallNotes = [] // noted once the wall's first OFP id is known
    if (he !== undefined && he !== h) wallNotes.push(`wall ${a.id}: sloped top ${h}->${he} cm, written at the higher height`)
    let pts = [[xs, ys], [xe, ye]]
    const ae = a.arcExtent !== undefined ? f(a.arcExtent) : 0
    if (ae) {
      // The centre line is a circular arc; positive arcExtent bulges to the
      // left of start->end as seen on screen.
      const L = Math.hypot(xe - xs, ye - ys)
      const k = Math.abs(ae) > Math.PI ? -(Math.PI + ae) / 2 : (Math.PI - ae) / 2
      const dist = -Math.tan(k) * L / 2
      const ang = Math.atan2(xs - xe, ye - ys)
      const cx = (xs + xe) / 2 + dist * Math.cos(ang), cy = (ys + ye) / 2 + dist * Math.sin(ang)
      const a0 = Math.atan2(ys - cy, xs - cx), R = Math.hypot(xs - cx, ys - cy)
      const a1 = Math.atan2(ye - cy, xe - cx)
      let sweep = a1 - a0
      while (sweep > Math.PI * 2) sweep -= 2 * Math.PI
      while (sweep < -Math.PI * 2) sweep += 2 * Math.PI
      if (Math.abs(Math.abs(sweep) - Math.abs(ae)) > 1e-3) sweep = sweep > 0 ? sweep - 2 * Math.PI : sweep + 2 * Math.PI
      const n = Math.max(2, Math.ceil(Math.abs(ae) / (Math.PI / 36))) // 5 degree segments
      pts = Array.from({ length: n + 1 }, (_, i) => [cx + R * Math.cos(a0 + sweep * i / n), cy + R * Math.sin(a0 + sweep * i / n)])
      pts[0] = [xs, ys]
      pts[n] = [xe, ye]
      wallNotes.push(`wall ${a.id}: round wall (arcExtent ${ae} rad, radius ${R.toFixed(1)} cm) written as ${n} straight walls`)
    }
    const segs = []
    for (let i = 0; i < pts.length - 1; i++) {
      const id = uid(pts.length > 2 ? `${a.id}.${i}` : a.id)
      const wall = { id, start: P(...pts[i]), end: P(...pts[i + 1]), ...common, extensions: i === 0 ? ext(extra) : ext({ partOf: a.id }) }
      if (i > 0) wall.connections = [{ at: 'start', to: segs[i - 1].ofpId, toEnd: 'end' }]
      ofp.walls.push(wall)
      segs.push({ ofpId: id, a: pts[i], b: pts[i + 1], t, wall })
    }
    for (const text of wallNotes) note('changed', segs[0].ofpId, text)
    wallInfo[a.id] = { segs, el: w }
  }
  // Joins: Sweet Home 3D mitres two walls only when each names the other.
  let oneSided = 0
  for (const w of wallEls) {
    const a = w.attrs, me = wallInfo[a.id]
    for (const at of ['Start', 'End']) {
      const other = a[`wallAt${at}`]
      if (!other || !wallInfo[other]) continue
      const o = wallInfo[other].el.attrs
      const myX = f(a[`x${at}`]), myY = f(a[`y${at}`])
      let toEnd
      if (o.wallAtStart === a.id && f(o.xStart) === myX && f(o.yStart) === myY) toEnd = 'start'
      else if (o.wallAtEnd === a.id && f(o.xEnd) === myX && f(o.yEnd) === myY) toEnd = 'end'
      else if (o.wallAtStart === a.id) toEnd = 'start'
      else if (o.wallAtEnd === a.id) toEnd = 'end'
      if (!toEnd) { oneSided++; continue }
      if (a.id > other) continue // state each join once
      const seg = at === 'Start' ? me.segs[0] : me.segs.at(-1)
      const oseg = toEnd === 'start' ? wallInfo[other].segs[0] : wallInfo[other].segs.at(-1)
      ;(seg.wall.connections ||= []).push({ at: at.toLowerCase(), to: oseg.ofpId, toEnd })
    }
  }
  if (oneSided) note('lost', null, `${oneSided} one-sided wallAtStart/wallAtEnd references (Sweet Home 3D draws no join for them): no connection written`)

  // ---- furniture, doors and windows (groups flattened, group name as a tag) ----
  // except a group that is one railing, one staircase or one double door in several pieces,
  // as the OFP writer makes them: that is read as the one piece it stands for
  const pieces = []
  ;(function walk (els, group, groupLevel) {
    for (const el of els) {
      const whole = el.name === 'furnitureGroup' ? (railingRun(el) ?? stairGroup(el) ?? doorPair(el)) : undefined
      if (whole) pieces.push({ el: whole, group, level: whole.attrs.level ?? el.attrs.level ?? groupLevel })
      else if (el.name === 'furnitureGroup') walk(el.children, [...(group || []), el.attrs.name], el.attrs.level ?? groupLevel)
      else if (['pieceOfFurniture', 'doorOrWindow', 'light', 'shelfUnit'].includes(el.name)) pieces.push({ el, group, level: el.attrs.level ?? groupLevel })
    }
  })(home.children)

  ofp.openings = []
  ofp.items = []
  ofp.floorOpenings = []
  const segAll = Object.values(wallInfo).flatMap(w => w.segs.map(s => ({ ...s, level: w.el.attrs.level })))
  let hosted = 0, unhosted = 0
  for (const { el, group, level } of pieces) {
    let asItem // a door or window with no host wall, noted once it has its item id
    const a = el.attrs
    const x = f(a.x), y = f(a.y), w = f(a.width), d = f(a.depth), h = f(a.height), angle = f(a.angle, 0)
    if (el.name === 'doorOrWindow') {
      // Host: a wall on the same level, parallel within about 5 degrees,
      // whose body the piece's centre line crosses; the nearest wins.
      let best
      for (const s of segAll) {
        if ((s.level || '') !== (level || '')) continue
        const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], L = Math.hypot(dx, dy)
        if (!L) continue
        const wa = Math.atan2(dy, dx)
        let da = Math.abs(((angle - wa) % Math.PI + Math.PI) % Math.PI)
        da = Math.min(da, Math.PI - da)
        if (da > 0.09) continue
        const along = ((x - s.a[0]) * dx + (y - s.a[1]) * dy) / L
        const across = Math.abs(((x - s.a[0]) * dy - (y - s.a[1]) * dx) / L)
        if (along < -1 || along > L + 1 || across > s.t / 2 + d / 2 + 1) continue
        if (!best || across < best.across) best = { s, along, across, L }
      }
      const sashes = kids(el, 'sash')
      // Door, window or doorway, and how it opens, from what the file
      // encodes, never from the name typed for it: the default catalogue's
      // id says what the piece is (a door frame is a doorway, a garage door a
      // door), and otherwise an opening whose hole starts at the floor is a
      // door and any other a window. So the slider window at floor level is
      // a sliding door.
      const kindId = readableId(a.catalogId)
      const holeBottom = f(a.elevation, 0) + h * (1 - f(a.wallTop, 0) - f(a.wallHeight, 1))
      const atFloor = holeBottom <= FLOOR_TOLERANCE
      const isDoorway = /frame/i.test(kindId) && !sashes.length
      const isWindow = !isDoorway && !/door/i.test(kindId) && !atFloor
      if (!best) {
        unhosted++
        asItem = `doorOrWindow "${a.name}" at (${x}, ${y}): no host wall found, written as an item`
        notes.push(asItem)
      } else {
        hosted++
        const ww = f(a.wallWidth, 1), wl = f(a.wallLeft, 0), wh = f(a.wallHeight, 1), wt = f(a.wallTop, 0)
        // centre of the hole along the piece's width, projected onto the wall
        const mir = a.modelMirrored === 'true' ? -1 : 1
        const off = mir * (wl + ww / 2 - 0.5) * w
        const cx = x + off * Math.cos(angle), cy = y + off * Math.sin(angle)
        const { s, L } = best
        const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1]
        const along = ((cx - s.a[0]) * dx + (cy - s.a[1]) * dy) / L
        const op = {
          id: uid(a.id || `dw-${ofp.openings.length}`), wall: s.ofpId, kind: isDoorway ? 'doorway' : isWindow ? 'window' : 'door',
          position: r4(along / 100), width: r4(w * ww / 100), height: r4(h * wh / 100)
        }
        const sill = f(a.elevation, 0) + h * (1 - wt - wh)
        if (sill > 0.05 || op.kind === 'window') op.sillHeight = r4(sill / 100)
        const cut = a.cutOutShape
        if (cut && cut !== UNIT_SQUARE) {
          const m = cut.match(/^M0,1 (?:v-([\d.]+) )?a0\.5,([\d.]+) 0 1,1 1,0/)
          if (m) {
            op.shape = 'arched'
            op.archRise = r4(h * wh * f(m[2]) / 100)
          } else note('changed', op.id, `opening ${op.id}: cut-out "${cut}" has no OFP outline; written rectangular`)
        }
        if (op.kind !== 'doorway') {
          if (sashes.length) {
            // A sash is hinged at xAxis (a fraction of the width from the
            // piece's left as drawn) and its open leaf lies along endAngle:
            // local vector (cos, -sin), y down. Mirroring flips x only.
            const sa = sashes[0].attrs
            const sweep = f(sa.endAngle) - f(sa.startAngle)
            const fx = -Math.sin(angle), fy = Math.cos(angle) // the piece's front (local +y) in plan, y down
            const sideCross = dx * fy - dy * fx // > 0: the front is to the right of the wall as seen on screen
            const leafSide = -Math.sin(f(sa.endAngle)) > 0 ? 1 : -1 // 1: the open leaf lies towards the front
            op.swingSide = sideCross * leafSide > 0 ? 'right' : 'left'
            const hingeLocal = (mir === 1 ? f(sa.xAxis) : 1 - f(sa.xAxis)) - 0.5
            const hx = x + hingeLocal * w * Math.cos(angle), hy = y + hingeLocal * w * Math.sin(angle)
            const hAlong = ((hx - s.a[0]) * dx + (hy - s.a[1]) * dy) / L
            op.hingeEnd = hAlong < along ? 'start' : 'end'
            op.operation = isWindow ? 'sideHung' : 'swing'
            if (sashes.length > 1) op.leaves = sashes.length
            const open = Math.abs(sweep) * 180 / Math.PI
            if (Math.abs(open - 90) > 0.5 && !isWindow) op.openAngle = r3(Math.min(open, 180))
          } else if (/slider|sliding/i.test(kindId)) op.operation = 'sliding'
          else if (/hung|garage/i.test(kindId)) op.operation = 'verticalSliding'
          else if (!isWindow) note('changed', op.id, `door ${op.id}: its catalogue piece does not say how it opens, and it has no sash; operation omitted (reads as swing)`)
        }
        if (op.kind === 'door' && /french|slider/i.test(readableId(a.catalogId))) op.glazed = true
        if (color(a.color)) op.finish = { color: color(a.color) }
        if (group) op.tags = group
        op.extensions = ext({ catalogId: a.catalogId, name: a.name, angle: f(a.angle), depth: d, wallThickness: a.wallThickness, wallDistance: a.wallDistance, cutOutShape: cut, sashes: sashes.length || undefined, boundToWall: a.boundToWall, modelMirrored: a.modelMirrored })
        if (op.position - op.width / 2 < -0.0001 || op.position + op.width / 2 > L / 100 + 0.0001) note('changed', op.id, `opening ${op.id}: overhangs its wall segment ${s.ofpId}`)
        ofp.openings.push(op)
        continue
      }
    }
    // A railing piece is an open wall (a balustrade) along its length.
    if (isRailing(el)) {
      const ux = Math.cos(angle) * w / 2, uy = Math.sin(angle) * w / 2
      const wall = {
        id: uid(a.id || `railing-${ofp.walls.length}`), name: a.name, level: lvl(level), start: P(x - ux, y - uy), end: P(x + ux, y + uy),
        leftWidth: r4(d / 200), rightWidth: r4(d / 200), height: r4(h / 100), construction: 'open',
        extensions: ext({ catalogId: a.catalogId, model: a.model, elevation: f(a.elevation) || undefined })
      }
      if (group) wall.tags = group
      ofp.walls.push(wall)
      if (asItem) entries.push(entryOf('changed', wall.id, asItem))
      continue
    }
    const item = {
      id: uid(a.id || `p-${ofp.items.length}`), name: a.name, type: itemType({ catalogId: a.catalogId }), vendor: 'sweethome3d', catalogId: a.catalogId,
      level: lvl(level), position: P(x, y), width: r4(f(a.widthInPlan, w) / 100), depth: r4(f(a.depthInPlan, d) / 100), height: r4(f(a.heightInPlan, h) / 100)
    }
    if (f(a.elevation, 0)) item.elevation = r4(f(a.elevation) / 100)
    if (angle) item.rotation = deg(angle)
    if (a.modelMirrored === 'true') item.mirror = true
    if (color(a.color)) item.finish = { color: color(a.color) }
    if (group) item.tags = group
    if (!item.catalogId) delete item.catalogId
    item.extensions = ext({ model: a.model, doorOrWindow: el.name === 'doorOrWindow' || undefined, creator: a.creator, visible: a.visible, pitch: a.pitch, roll: a.roll, power: a.power, staircaseCutOutShape: a.staircaseCutOutShape, materials: kids(el, 'material').length || undefined })
    ofp.items.push(item)
    if (asItem) entries.push(entryOf('changed', item.id, asItem))
    if (a.staircaseCutOutShape) {
      // The cut-out is cut in the floor of each level the stair's top
      // reaches; written here for the level directly above.
      const myLevel = levelOf(level)
      const above = levelEls.filter(l => myLevel && f(l.attrs.elevation) > f(myLevel.attrs.elevation) &&
        f(l.attrs.elevation) <= f(myLevel.attrs.elevation) + f(a.elevation, 0) + h + 0.01)
        .sort((p, q) => f(p.attrs.elevation) - f(q.attrs.elevation))[0]
      const ring = parseStraightPath(a.staircaseCutOutShape)
      if (above && ring) {
        const c = Math.cos(angle), sn = Math.sin(angle)
        // the cut-out turns with a mirrored model
        const corner = ([u, v]) => {
          const lx = ((a.modelMirrored === 'true' ? 1 - u : u) - 0.5) * w, ly = (v - 0.5) * d
          return P(x + lx * c - ly * sn, y + lx * sn + ly * c)
        }
        ofp.floorOpenings.push({ id: uid(`${item.id}-hole`), level: levelMap[above.attrs.id], polygon: { outer: ring.map(corner) } })
      } else note('changed', item.id, `stair ${item.id}: floor opening not written (${above ? `cut-out "${a.staircaseCutOutShape}" is not made of straight lines` : 'no level above within the stair\'s reach'})`)
      note('changed', item.id, `stair ${item.id} "${a.name}": written as an item of type ${item.type} (an OFP staircase needs flights the file does not give)`)
    }
  }
  note('info', null, `openings: ${hosted} hosted, ${unhosted} with no host wall`)

  // ---- rooms: named -> room (outline kept as derived.polygon); unnamed -> area ----
  ofp.rooms = []
  ofp.areas = []
  for (const rm of kids(home, 'room')) {
    const a = rm.attrs
    let ring = kids(rm, 'point').map(p => P(f(p.attrs.x), f(p.attrs.y)))
    ring = ring.filter((p, i) => {
      const q = ring[(i + 1) % ring.length]
      return p[0] !== q[0] || p[1] !== q[1]
    })
    if (ring.length < 3 || Math.abs(ringArea(ring)) < 1e-6) { note('lost', a.id || null, `room ${a.id || a.name}: degenerate polygon, dropped`); continue }
    const roomExt = ext({ id: a.id, floorVisible: a.floorVisible, ceilingVisible: a.ceilingVisible, ceilingColor: a.ceilingColor, ceilingFlat: a.ceilingFlat, areaVisible: a.areaVisible, nameXOffset: a.nameXOffset, nameYOffset: a.nameYOffset })
    const floorFinish = color(a.floorColor) ? { color: color(a.floorColor) } : undefined
    // Sweet Home 3D allows a room outline that touches itself; OFP does not
    const touches = ringTouchesItself(ring)
    if (touches && !a.name) { note('lost', a.id || null, `area ${a.id || ''}: its outline crosses or touches itself, which an OFP ring may not; dropped`); continue }
    if (a.name) {
      // the name is drawn at the centre of the polygon's bounding box plus
      // its offsets: that is the OFP room's point when it lies inside
      const cm = kids(rm, 'point').map(p => [f(p.attrs.x), f(p.attrs.y)])
      const xs = cm.map(p => p[0]), ys = cm.map(p => p[1])
      const namePt = P((Math.min(...xs) + Math.max(...xs)) / 2 + f(a.nameXOffset, 0), (Math.min(...ys) + Math.max(...ys)) / 2 + f(a.nameYOffset, -40))
      const pt = insideRing(namePt, ring) ? namePt : interiorPoint(ring)
      const id = uid(a.id || `room-${ofp.rooms.length}`)
      if (touches) note('changed', id, `room ${id}: its outline crosses or touches itself, which an OFP ring may not; written without derived.polygon (its outline is found from the walls)`)
      // Sweet Home 3D has no room types: the room keeps its name, and no use
      ofp.rooms.push({ id, name: a.name, level: lvl(a.level), point: [r4(pt[0]), r4(pt[1])], floorFinish, derived: touches ? undefined : { polygon: { outer: ring }, area: r4(Math.abs(ringArea(ring))) }, extensions: roomExt })
    } else {
      ofp.areas.push({ id: uid(a.id || `area-${ofp.areas.length}`), level: lvl(a.level), polygon: { outer: ring }, floorFinish, extensions: roomExt })
    }
  }

  // ---- dimensions, labels, polylines, compass ----
  ofp.dimensions = kids(home, 'dimensionLine').map((dm, i) => {
    const a = dm.attrs
    const o = { id: uid(a.id || `dim-${i}`), level: lvl(a.level), from: P(f(a.xStart), f(a.yStart)), to: P(f(a.xEnd), f(a.yEnd)) }
    const off = -f(a.offset, 0) / 100 // Sweet Home 3D: positive is right of start->end on screen; OFP: left
    if (off) o.offset = r4(off)
    if (f(a.elevationStart, 0) || f(a.elevationEnd, 0)) note('changed', o.id, `dimension ${o.id}: has elevations (a 3D or vertical dimension), drawn on plan only`)
    return o
  })
  ofp.labels = kids(home, 'label').map((lb, i) => {
    const a = lb.attrs, ts = kids(lb, 'textStyle')[0]?.attrs || {}
    const text = kids(lb, 'text')[0]?.text ?? ''
    const size = f(ts.fontSize, 18)
    const up = labelRaise(text, size)
    const ang = f(a.angle, 0)
    const o = { id: uid(a.id || `label-${i}`), level: lvl(a.level), text, size: r4(size / 100), position: P(f(a.x) + up * Math.sin(ang), f(a.y) - up * Math.cos(ang)) }
    if (ang) o.rotation = deg(ang)
    if (color(a.color)) o.style = { fill: color(a.color) }
    o.extensions = ext({ x: f(a.x), y: f(a.y), fontName: ts.fontName, bold: ts.bold, italic: ts.italic, alignment: ts.alignment, outlineColor: a.outlineColor, elevation: a.elevation, pitch: a.pitch })
    return o
  })
  ofp.shapes = kids(home, 'polyline').map((pl, i) => {
    const a = pl.attrs, pts = kids(pl, 'point').map(p => [f(p.attrs.x), f(p.attrs.y)])
    const id = uid(a.id || `polyline-${i}`)
    const style = { stroke: color(a.color), width: r4(f(a.thickness, 1) / 100), dash: DASH[a.dashStyle || 'SOLID'] }
    if (!style.dash) { note('changed', id, `polyline ${i}: custom dash pattern, drawn solid`); delete style.dash }
    let shape
    if (a.joinStyle === 'CURVED') {
      // cubic segments whose handles are (next - previous) / 3.625
      const n = pts.length, closed = a.closedPath === 'true'
      const cp = pts.map((p, i) => {
        const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n]
        const hd = [(next[0] - prev[0]) / 3.625, (next[1] - prev[1]) / 3.625]
        const isFirst = i === 0 && !closed, isLast = i === n - 1 && !closed
        const o = { at: P(...p) }
        if (!isFirst) o.in = [r4(-hd[0] / 100), r4(hd[1] / 100)]
        if (!isLast) o.out = [r4(hd[0] / 100), r4(-hd[1] / 100)]
        return o
      })
      shape = { kind: 'curve', points: cp, closed: closed || undefined }
    } else if (a.closedPath === 'true' && pts.length >= 3) shape = { kind: 'polygon', outer: pts.map(p => P(...p)) }
    else shape = { kind: 'polyline', points: pts.map(p => P(...p)) }
    if ((a.startArrowStyle && a.startArrowStyle !== 'NONE') || (a.endArrowStyle && a.endArrowStyle !== 'NONE')) note('changed', id, `polyline ${i}: arrowheads lost`)
    return { id, level: lvl(a.level), ...shape, style, extensions: ext({ capStyle: a.capStyle, joinStyle: a.joinStyle, startArrowStyle: a.startArrowStyle, endArrowStyle: a.endArrowStyle }) }
  })
  const cmp = kids(home, 'compass')[0]
  if (cmp) {
    const a = cmp.attrs
    ofp.metadata.northAngle = deg(f(a.northDirection, 0))
    if (a.visible !== 'false') ofp.compasses = [{ id: uid('compass'), position: P(f(a.x), f(a.y)), size: r4(f(a.diameter) / 100) }]
    note('info', null, 'compass latitude and longitude not written: Sweet Home 3D fills them from the time zone, so they are not known to be a choice')
  }

  for (const k of Object.keys(ofp)) if (Array.isArray(ofp[k]) && !ofp[k].length) delete ofp[k]
  const out = clean(ofp)
  return { ofp: out, notes, entries: [...entries, ...appOnlyEntries(out, 'sweethome3d', 'Sweet Home 3D')], complete: false, warnings: [] }
}

// Sweet Home 3D anchors a label at the baseline of its last line; OFP at the
// centre of the block. Nominal metrics: line height 1.15 em, ascent 0.8 em,
// descent 0.2 em. Returns how far (cm, up the screen) the centre lies above
// the anchor.
export function labelRaise (text, size) {
  const lines = text.split('\n').length
  return (lines - 1) * 1.15 * size / 2 + (0.8 - 0.2) * size / 2
}

const clean = v => Array.isArray(v)
  ? v.map(clean)
  : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, clean(x)]))
    : v

export function counts (ofp) {
  const n = k => ofp[k]?.length ?? 0
  return {
    walls: n('walls'), openings: n('openings'), rooms: n('rooms'), areas: n('areas'), items: n('items'), levels: n('levels'),
    floorOpenings: n('floorOpenings'), labels: n('labels'), dimensions: n('dimensions'), shapes: n('shapes')
  }
}
