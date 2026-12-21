// OpenFloorPlan 0.0.1 -> Sweet Home 3D.
//
// convert(doc) returns { xml, notes, entries, complete, warnings }: the
// Home.xml text, a list of what was approximated or left out, and the same
// as report entries (see src/entries.mjs).
//
// The .sh3d written is that Home.xml alone, not a zip. Every piece names a
// piece of Sweet Home 3D's default catalogue (its catalogId and the path of its
// model inside the app), and Sweet Home 3D, finding no zip to read models from,
// takes them from that catalogue, as it does for its own demo homes. So the
// file carries no model, and shows the catalogue's furniture, doors and
// windows. Absent OFP values take the spec's defaults before anything is
// written.

import { el, xmlDocument } from './xml.mjs'
import { BOX, STAIRCASE, RAILING, forType, forOpening } from './catalogue.mjs'
import {
  levelIndex, wallById, wallCentre, cornerJoins, itemHeightUnderWorktops, joinedCentres, elementLevel, wallHeight, itemPlacement, itemHeight, itemHeightDefaulted, flattenShape,
  labelPosition, dimensionEnds, xmlId, mod360, LINE_WIDTH, alongFromStart, openingHeight, openingSill, stairFootprint, stairRise
} from './ofp.mjs'
import { labelRaise } from './sh3d-to-ofp.mjs'
import { roomOutline as findOutline } from './room-outline.mjs'
import { entryOf } from './entries.mjs'

export const FORMAT_VERSION = '7400'
const FRAME = 0.01 // how far a door or window frame reaches past its hole, m

const fmt = v => {
  const r = Math.round(v * 10000) / 10000 + 0
  return Number.isInteger(r) ? r.toFixed(1) : String(r)
}
const cm = v => fmt(v * 100)
// angles in radians and fractions of a piece need more digits than lengths in cm
const fine = v => {
  const r = Math.round(v * 1e7) / 1e7 + 0
  return Number.isInteger(r) ? r.toFixed(1) : String(r)
}
const X = p => fmt(p[0] * 100)
const Y = p => fmt(-p[1] * 100)
const rad = d => fine(d * Math.PI / 180)
const argb = c => {
  if (typeof c !== 'string') return undefined
  let h = c.replace(/^#/, '')
  if (h.length === 3) h = h.split('').map(x => x + x).join('')
  return /^[0-9a-fA-F]{6}$/.test(h) ? 'FF' + h.toUpperCase() : undefined
}
const UNMOVED = 'corner ends left apart (walls nearly parallel, or their centre lines cross too far away)'
const DASH = { solid: 'SOLID', dotted: 'DOT', dashed: 'DASH', dashDot: 'DASH_DOT', dashDotDot: 'DASH_DOT_DOT' }

// flipSash writes every leaf on the wrong side: a fault injected on purpose,
// so a test can show the consistency check catches it.
export function convert (doc, { roomOutline = findOutline, flipSash = false } = {}) {
  if (!doc || typeof doc !== 'object' || typeof doc.openfloorplan !== 'string') throw new Error('not an OFP document (no "openfloorplan" version)')
  const notes = [], entries = []
  // kind: 'lost', 'changed' or 'info'; id null for the file as a whole
  // Elements left out whole: they get their 'lost' entry and nothing about
  // their properties, which are not in the output either.
  const notWritten = new Set()
  const note = (kind, id, text) => {
    if (kind === 'lost' && id !== null) notWritten.add(id)
    notes.push(text)
    entries.push(entryOf(kind, id, text))
  }
  // Listed together in the notes, one entry per element: ids is an id, null
  // for the file, or a list; suffix says more about each. Most say what an
  // element that is still written loses, so they are 'changed' (in the
  // output, but different); a whole element or the file's own data left out
  // is 'lost'.
  const lost = new Map() // "what" -> [ids, as the notes show them]
  const lose = (what, ids, { kind = 'changed', suffix } = {}) => {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(id => !(kind === 'changed' && notWritten.has(id)))
    if (!list.length) return
    if (!lost.has(what)) lost.set(what, [])
    for (const id of list) {
      if (kind === 'lost' && id !== null) notWritten.add(id)
      lost.get(what).push(id === null ? 'file' : suffix ? `${id} (${suffix})` : id)
      entries.push(entryOf(kind, id, suffix ? `${what} (${suffix})` : what, what))
    }
  }
  // Listed as a number: one entry for the file
  const loseCount = (what, n) => {
    if (!lost.has(what)) lost.set(what, [])
    lost.get(what).push(`${n}`)
    entries.push(entryOf('lost', null, `${what}: ${n}`, what))
  }
  const levels = levelIndex(doc)
  const walls = wallById(doc)

  // ---- ids: OFP ids made valid XML names, unique ----
  const taken = new Set(), idMap = new Map()
  const idFor = id => {
    if (idMap.has(id)) return idMap.get(id)
    const base = xmlId(id)
    let x = base, i = 1
    while (taken.has(x)) x = `${base}-${i++}`
    taken.add(x)
    idMap.set(id, x)
    if (x !== id) note('info', id, `id "${id}" written as "${x}" (not a valid XML name, or taken)`)
    return x
  }
  for (const list of ['levels', 'walls', 'openings', 'rooms', 'areas', 'items', 'worktops', 'stairs', 'floorOpenings', 'shapes', 'labels', 'dimensions']) {
    for (const e of doc[list] || []) if (e.id !== undefined) idFor(e.id)
  }
  const levelAttr = e => (levels.levels.length ? idFor(levels.of(e.level).id) : undefined)

  // ---- catalogue pieces ----
  const ref = p => ({ catalogId: p.catalogId, icon: p.icon, model: p.model })
  const boxed = []

  // ---- levels ----
  const levelEls = levels.levels.map((l, i) => {
    const below = levels.levels[i - 1]
    let floorThickness = 0.12
    if (below) {
      const gap = l.elevation - (below.elevation + below.height)
      floorThickness = Math.max(0, gap)
      if (gap < 0) note('changed', l.id, `level ${l.id}: starts ${fmt(-gap * 100)} cm below the top of the level under it; floor thickness written as 0`)
    }
    if (l.cutHeight !== undefined) lose('level cutHeight', l.id)
    if (l.footprint) lose('level footprint', l.id)
    if (l.offset && (l.offset[0] || l.offset[1])) lose('level offset (sheet placement; coordinates stay level-local)', l.id)
    // as Sweet Home 3D writes it: the order among levels at the same elevation
    const elevationIndex = levels.levels.slice(0, i).filter(o => o.elevation === l.elevation).length
    return el('level', { id: idFor(l.id), name: l.name ?? l.id, elevation: cm(l.elevation), floorThickness: cm(floorThickness), height: cm(l.height), elevationIndex: String(elevationIndex) })
  })

  // ---- walls ----
  // Corner joins: each corner connection becomes wallAtStart / wallAtEnd on
  // both walls (Sweet Home 3D joins two walls only when each names the other).
  // Ends of joined walls are moved to where their centre lines cross.
  const { join, tJunctions, otherJoins, crowded } = cornerJoins(doc)
  const { centres, unmoved } = joinedCentres(doc, join)
  // each pair "a:end b:start" is one entry for each of its walls
  for (const pair of unmoved) {
    for (const end of pair.split(' ')) {
      entries.push(entryOf('changed', end.slice(0, end.lastIndexOf(':')), `corner ends left apart (${pair})`, UNMOVED))
    }
  }
  if (unmoved.length) {
    if (!lost.has(UNMOVED)) lost.set(UNMOVED, [])
    lost.get(UNMOVED).push(...unmoved)
  }
  if (tJunctions) loseCount('T-junction connections (coordinates kept)', tJunctions)
  if (otherJoins) loseCount('connections to separators', otherJoins)
  if (crowded) note('lost', null, `${crowded} corner connections not written: Sweet Home 3D joins only two walls at an end`)

  // An open wall (a balustrade or railing) is the catalogue's railing piece
  // along its centre line, not a wall: Sweet Home 3D's walls are solid.
  const isOpen = id => (doc.walls || []).some(o => o.id === id && o.construction === 'open')
  const joinTo = (w, end) => {
    const j = join.get(`${w.id}:${end}`)
    return j && !isOpen(j.wall) ? idFor(j.wall) : undefined
  }
  const railingEls = []
  const wallEls = (doc.walls || []).map(w => {
    const c = centres.get(w.id)
    if (w.construction === 'open') {
      const mid = [(c.start[0] + c.end[0]) / 2, (c.start[1] + c.end[1]) / 2]
      const length = Math.hypot(c.end[0] - c.start[0], c.end[1] - c.start[1])
      let angle = Math.atan2(-(c.end[1] - c.start[1]), c.end[0] - c.start[0])
      if (angle < 0) angle += 2 * Math.PI
      if (w.material) lose('wall material', w.id)
      for (const side of ['leftFinish', 'rightFinish']) if (w[side]) lose(`open wall ${side}`, w.id)
      if (w.connections?.length) lose('open wall connections (a railing piece joins nothing)', w.id)
      railingEls.push(el('pieceOfFurniture', {
        id: idFor(w.id), level: levelAttr(w), name: w.name ?? 'Balustrade', ...ref(RAILING),
        x: X(mid), y: Y(mid), elevation: '0.0', angle: angle ? fine(angle) : undefined,
        width: cm(length), depth: cm(Math.max(c.thickness, 0.01)), height: cm(wallHeight(w, levels))
      }))
      return undefined
    }
    if (w.material) lose('wall material', w.id)
    for (const side of ['leftFinish', 'rightFinish']) if (w[side]?.material) lose(`wall ${side}.material`, w.id)
    if ((w.leftWidth ?? 0) !== (w.rightWidth ?? 0)) lose('wall reference line side (written centred)', w.id)
    return el('wall', {
      id: idFor(w.id), level: levelAttr(w),
      wallAtStart: joinTo(w, 'start'), wallAtEnd: joinTo(w, 'end'),
      xStart: X(c.start), yStart: Y(c.start), xEnd: X(c.end), yEnd: Y(c.end),
      height: cm(wallHeight(w, levels)), thickness: cm(c.thickness),
      leftSideColor: argb(w.leftFinish?.color), rightSideColor: argb(w.rightFinish?.color)
    })
  }).filter(Boolean)
  if (doc.separators?.length) lose('separators (they bound rooms only)', doc.separators.map(s => s.id), { kind: 'lost' })

  // ---- pieces: items and worktops ----
  const pieceEls = [...railingEls]
  for (const it of doc.items || []) {
    const place = itemPlacement(it, walls)
    if (!place) { note('lost', it.id, `item ${it.id}: hosted on a missing wall, not written`); continue }
    if (it.host && !walls.has(it.host.wall)) note('changed', it.id, `item ${it.id}: its host wall ${it.host.wall} is missing; written at its derived position on the lowest level`)
    if (it.host) lose('item host (resolved position written)', it.id)
    if (itemHeightDefaulted(it)) note('changed', it.id, `item ${it.id}: no height, written ${fmt(itemHeight(it) * 100)} cm`)
    const { height: itHeight, under } = itemHeightUnderWorktops(it, doc, place)
    if (under) lose('item height above a worktop\'s underside (trimmed to it)', it.id, { suffix: `under ${under}` })
    if (it.vendor !== undefined && it.vendor !== 'sweethome3d') lose('item vendor and catalogId of other vendors', it.id)
    if (it.finish?.material) lose('item finish.material', it.id)
    // An item read from Sweet Home 3D's default catalogue goes back as that
    // piece; any other as the catalogue's piece for its type, else a box.
    // (a door or window read with no wall is an item here, but its catalogue
    // piece is a door or window, which cannot stand as furniture)
    const own = it.extensions?.sweethome3d?.model
    const original = it.vendor === 'sweethome3d' && it.catalogId && !it.extensions?.sweethome3d?.doorOrWindow &&
      typeof own === 'string' && /^com\/eteks\/sweethome3d\/io\/resources\/.+\.obj$/.test(own)
      ? { catalogId: it.catalogId, model: own } : undefined
    if (it.vendor === 'sweethome3d' && it.catalogId && !original) note('changed', it.id, `item ${it.id}: catalogue piece ${it.catalogId} is not in the default catalogue; written as the piece for its type`)
    const p = original ?? forType(it.type)
    if (!p) boxed.push(it.id)
    pieceEls.push(el('pieceOfFurniture', {
      id: idFor(it.id), level: levelAttr(it.host ? walls.get(it.host.wall) ?? {} : it), name: it.name ?? it.type ?? 'Item',
      ...(original ? { catalogId: original.catalogId, model: original.model } : ref(p ?? BOX)),
      x: X(place.position), y: Y(place.position), elevation: cm(it.elevation ?? 0), angle: place.rotation ? rad(place.rotation) : undefined,
      width: cm(it.width), depth: cm(it.depth), height: cm(itHeight),
      modelMirrored: it.mirror ? 'true' : undefined, color: argb(it.finish?.color),
      // a stair read from Sweet Home 3D keeps its cut-out in its extension
      staircaseCutOutShape: typeof it.extensions?.sweethome3d?.staircaseCutOutShape === 'string' ? it.extensions.sweethome3d.staircaseCutOutShape : undefined
    }))
  }
  for (const wt of doc.worktops || []) {
    const pts = wt.polygon.outer
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
    const top = wt.elevation ?? 0.9, t = wt.thickness ?? 0.03
    lose('worktop outline (written as its bounding box; comes back as an item)', wt.id)
    pieceEls.push(el('pieceOfFurniture', {
      id: idFor(wt.id), level: levelAttr(wt), name: wt.name ?? 'Worktop',
      x: X([(minX + maxX) / 2, (minY + maxY) / 2]), y: Y([(minX + maxX) / 2, (minY + maxY) / 2]), elevation: cm(top - t),
      ...ref(BOX), width: cm(maxX - minX), depth: cm(maxY - minY), height: cm(t), color: argb(wt.finish?.color)
    }))
  }

  // ---- openings: a doorOrWindow centred in its wall, turned to it ----
  // The piece's x axis runs along the wall from start to end, so its front
  // (local +y, where a sash at yAxis 1 opens to) is the wall's right side.
  const SASH_OPS = new Set(['swing', 'sideHung'])
  for (const op of doc.openings || []) {
    const w = walls.get(op.wall)
    if (!w) { note('lost', op.id, `opening ${op.id}: its wall ${op.wall} is missing, not written`); continue }
    const c = wallCentre(w)
    const centre = [c.start[0] + c.dir[0] * alongFromStart(op, c.length), c.start[1] + c.dir[1] * alongFromStart(op, c.length)]
    const height = openingHeight(op, w, levels), sill = openingSill(op)
    const isWindow = op.kind === 'window', isDoorway = op.kind === 'doorway'
    const operation = isDoorway ? undefined : op.operation ?? (isWindow ? 'fixed' : 'swing')
    const keptOps = isWindow ? ['fixed', 'sideHung', 'sliding', 'verticalSliding'] : ['swing', 'sliding', 'verticalSliding']
    if (operation && !keptOps.includes(operation)) lose(`opening operation "${operation}" (no sash; reads back as ${isWindow ? 'fixed' : 'swing'})`, op.id)
    if (op.kind === 'gate') lose('opening kind "gate" (written as a door)', op.id)
    if (op.anchor === 'end') lose('opening anchor "end" (position kept; reads back from the start)', op.id)
    for (const k of ['glazed', 'inset', 'insetFace', 'revealFinish', 'leafConstruction', 'openFraction']) if (op[k] !== undefined) lose(`opening ${k}`, op.id)
    if (op.finish?.material) lose('opening finish.material', op.id)
    if (!SASH_OPS.has(operation) && operation && (op.hingeEnd || op.swingSide || op.leaves > 1)) lose('opening hingeEnd, swingSide and leaves of an operation with no sash', op.id)
    // The name carries the kind and operation back: the reader works from it.
    const name = isDoorway ? 'Door frame'
      : isWindow ? { sliding: 'Slider window', verticalSliding: 'Double-hung window', sideHung: 'Window', fixed: 'Fixed window' }[operation] ?? 'Window'
        : { sliding: 'Sliding door', verticalSliding: 'Hung garage door' }[operation] ?? (op.kind === 'gate' ? 'Gate' : 'Door')
    let cutOutShape = 'M0,0 v1 h1 v-1 z'
    if (op.shape === 'arched') {
      // a half-ellipse head of rise b over a straight part a, in the unit square
      const b = Math.min(1, (op.archRise ?? op.width / 2) / height), a = 1 - b
      cutOutShape = a > 1e-9 ? `M0,1 v-${fine(a)} a0.5,${fine(b)} 0 1,1 1,0 v${fine(a)} z` : `M0,1 a0.5,${fine(b)} 0 1,1 1,0 z`
      if (Math.abs((op.archRise ?? op.width / 2) - op.width / 2) > 1e-9) note('changed', op.id, `opening ${op.id}: arch written as a half ellipse (OFP's is a circular arc through the same three points)`)
    }
    // The piece is the hole plus FRAME on each side, above, below a window,
    // and in front of and behind the wall: the frame's outer faces then lie
    // inside the wall or clear of it, never in the plane of a reveal or a
    // wall face. wallLeft, wallWidth, wallTop, wallHeight, wallDistance and
    // wallThickness say where the hole is within it.
    const thickness = Math.max(c.thickness, 0.01)
    const below = sill >= FRAME ? FRAME : 0
    const pw = op.width + 2 * FRAME, ph = height + FRAME + below, pd = thickness + 2 * FRAME
    const sashes = []
    if (SASH_OPS.has(operation)) {
      const n = Math.max(1, Math.round(op.leaves ?? 1))
      const open = (isWindow ? 90 : op.openAngle ?? 90) * Math.PI / 180
      const front = ((op.swingSide ?? 'left') === 'right') !== (flipSash === true)
      const hingeAtStart = (op.hingeEnd ?? 'start') === 'start'
      for (let k = 0; k < n; k++) {
        // the first leaf is hinged at hingeEnd's jamb; a pair opens from both jambs
        const atStart = n === 2 ? (k === 0) === hingeAtStart : hingeAtStart
        // hinges at the hole's jambs, not the frame's outer edge
        const along = n === 2 ? (atStart ? 0 : op.width) : atStart ? k * op.width / n : op.width - k * op.width / n
        const xAxis = (FRAME + along) / pw
        const startAngle = atStart ? 0 : Math.PI
        const endAngle = atStart ? (front ? -open : open) : (front ? Math.PI + open : Math.PI - open)
        sashes.push(el('sash', { xAxis: fine(xAxis), yAxis: fine(front ? (FRAME + thickness) / pd : FRAME / pd), width: fine(op.width / n / pw), startAngle: fine(startAngle), endAngle: fine(endAngle) }))
      }
    }
    let angle = Math.atan2(-c.dir[1], c.dir[0])
    if (angle < 0) angle += 2 * Math.PI
    pieceEls.push(el('doorOrWindow', {
      id: idFor(op.id), level: levelAttr(w), name,
      x: X(centre), y: Y(centre), elevation: cm(sill - below), angle: fine(angle),
      width: cm(pw), depth: cm(pd), height: cm(ph),
      wallWidth: fine(op.width / pw), wallLeft: fine(FRAME / pw), wallHeight: fine(height / ph), wallTop: fine(FRAME / ph),
      ...ref(forOpening(op.kind, operation, op.leaves)),
      color: argb(op.finish?.color), wallThickness: fine(thickness / pd), wallDistance: fine(FRAME / pd), cutOutShape, wallCutOutOnBothSides: 'true', boundToWall: 'true'
    }, sashes))
  }

  // ---- stairs: one piece over the footprint, cutting the floor above ----
  const linked = new Set()
  for (const st of doc.stairs || []) {
    const fp = stairFootprint(st)
    if (!fp) { note('lost', st.id, `stair ${st.id}: no segments, not written`); continue }
    const { rise, base, from } = stairRise(st, levels)
    const height = rise ?? (from?.height ?? 2.4)
    if (rise === null) note('changed', st.id, `stair ${st.id}: no rise given (no "to" level, no "rise"); written ${fmt(height * 100)} cm high`)
    if (typeof st.from === 'object') note('changed', st.id, `stair ${st.id}: starts on a landing of another stair; written from its own level`)
    lose('stair segments, risers and landings (comes back as an item and a floor opening)', st.id)
    if (st.treadFinish) lose('stair treadFinish', st.id)
    const risers = (st.segments || []).reduce((s, g) => s + (g.type === 'flight' || g.type === 'winder' ? g.risers ?? 0 : 0), 0)
    const mdl = fp.straight && risers > 0 ? STAIRCASE : BOX
    if (!fp.straight) note('changed', st.id, `stair ${st.id}: not one straight run; written as a box over its bounding box`)
    const cx = fp.centre[0] * 100, cy = -fp.centre[1] * 100, a = fp.rotation * Math.PI / 180
    const wcm = fp.width * 100, dcm = fp.depth * 100
    // the floor opening's bounding box in the piece's unit square
    let cut
    const holes = (doc.floorOpenings || []).filter(f => f.stair === st.id)
    if (holes.length > 1) note('changed', st.id, `stair ${st.id}: ${holes.length} floor openings; only ${holes[0].id} written as its cut-out`)
    if (holes.length) {
      linked.add(holes[0].id)
      const uv = holes[0].polygon.outer.map(p => {
        const dx = p[0] * 100 - cx, dy = -p[1] * 100 - cy
        return [(dx * Math.cos(a) + dy * Math.sin(a)) / wcm + 0.5, (-dx * Math.sin(a) + dy * Math.cos(a)) / dcm + 0.5]
      })
      const us = uv.map(p => p[0]), vs = uv.map(p => p[1])
      const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs)
      if (u0 < -1e-6 || v0 < -1e-6 || u1 > 1 + 1e-6 || v1 > 1 + 1e-6) note('changed', holes[0].id, `stair ${st.id}: floor opening ${holes[0].id} reaches beyond the stair's footprint`)
      if (holes[0].polygon.outer.length !== 4 || holes[0].polygon.holes?.length) lose('floor opening outline (written as its bounding box in the stair\'s frame)', holes[0].id)
      cut = `M${fine(u0)},${fine(v0)} L${fine(u1)},${fine(v0)} L${fine(u1)},${fine(v1)} L${fine(u0)},${fine(v1)} z`
    } else note('info', st.id, `stair ${st.id}: no floor opening names it; no cut-out written`)
    pieceEls.push(el('pieceOfFurniture', {
      id: idFor(st.id), level: from ? idFor(from.id) : levelAttr({}), name: st.name ?? 'Staircase',
      x: fmt(cx), y: fmt(cy), elevation: cm(base), angle: fp.rotation ? fine(a) : undefined,
      ...ref(mdl), width: fmt(wcm), depth: fmt(dcm), height: cm(height), color: argb(st.finish?.color), staircaseCutOutShape: cut
    }))
  }
  for (const f of doc.floorOpenings || []) {
    if (linked.has(f.id)) continue
    if (f.stair && (doc.stairs || []).some(s => s.id === f.stair)) continue
    if ((doc.items || []).some(i => i.extensions?.sweethome3d?.staircaseCutOutShape)) note('lost', f.id, `floor opening ${f.id}: no stair; not written itself (an item's Sweet Home 3D cut-out may recreate it)`)
    else lose('floor opening with no stair', f.id, { kind: 'lost' })
  }

  // ---- rooms and areas ----
  const roomEls = []
  const ringPoints = ring => ring.map(p => el('point', { x: X(p), y: Y(p) }))
  for (const r of doc.rooms || []) {
    let ring = r.derived?.polygon?.outer
    if (!ring && roomOutline) {
      const found = roomOutline(r, doc)
      if (found.ring) ring = found.ring
      else note('lost', r.id, `room ${r.id}: ${found.reason}; not written`)
    } else if (!ring) note('lost', r.id, `room ${r.id}: no derived.polygon and no outline finder; not written`)
    if (!ring) continue
    if (r.use) lose('room use (the name is kept)', r.id)
    if (r.floorFinish?.material) lose('room floorFinish.material', r.id)
    const xs = ring.map(p => p[0] * 100), ys = ring.map(p => -p[1] * 100)
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
    roomEls.push(el('room', {
      id: idFor(r.id), level: levelAttr(r), name: r.name ?? 'Room',
      nameXOffset: fmt(r.point[0] * 100 - cx), nameYOffset: fmt(-r.point[1] * 100 - cy),
      floorColor: argb(r.floorFinish?.color)
    }, ringPoints(ring)))
    if (r.name === undefined) note('changed', r.id, `room ${r.id}: no name, written as "Room" (a room with no name reads back as an area)`)
  }
  for (const a of doc.areas || []) {
    if (a.polygon.holes?.length) lose('area holes', a.id)
    if (a.name !== undefined) lose('area name (a named room reads back as a room)', a.id)
    if (a.floorFinish?.material) lose('area floorFinish.material', a.id)
    roomEls.push(el('room', { id: idFor(a.id), level: levelAttr(a), floorColor: argb(a.floorFinish?.color) }, ringPoints(a.polygon.outer)))
  }

  // ---- shapes, dimensions, labels ----
  const polylineEls = []
  for (const s of doc.shapes || []) {
    const flat = flattenShape(s)
    if (!flat) { note('lost', s.id, `shape ${s.id}: kind "${s.kind}" not written`); continue }
    if (s.kind === 'ellipse' || s.kind === 'curve') lose(`shape ${s.kind} (flattened to straight lines)`, s.id)
    if (s.kind === 'polygon' && s.holes?.length) lose('shape polygon holes', s.id)
    if (s.style?.fill) lose('shape fill', s.id)
    if (s.name !== undefined) lose('shape name', s.id)
    const dash = s.style?.dash ?? 'solid'
    if (!DASH[dash]) lose(`shape dash "${dash}" (written solid)`, s.id)
    polylineEls.push(el('polyline', {
      id: idFor(s.id), level: levelAttr(s), thickness: cm(s.style?.width ?? LINE_WIDTH),
      dashStyle: DASH[dash] ?? 'SOLID', color: argb(s.style?.stroke), closedPath: flat.closed ? 'true' : undefined
    }, ringPoints(flat.points)))
  }
  const dimensionEls = []
  for (const d of doc.dimensions || []) {
    const ends = dimensionEnds(doc, d)
    if (!ends) { note('lost', d.id, `dimension ${d.id}: its ends cannot be found, not written`); continue }
    if (d.of) lose('dimension "of" (written free, at its ends)', d.id)
    dimensionEls.push(el('dimensionLine', {
      id: idFor(d.id), level: levelAttr(d.of ? walls.get(d.of.element) ?? d : d),
      xStart: X(ends.from), yStart: Y(ends.from), xEnd: X(ends.to), yEnd: Y(ends.to),
      offset: fmt(-(d.offset ?? 0) * 100) // Sweet Home 3D's positive offset is to the right on screen
    }))
  }
  const labelEls = []
  for (const lb of doc.labels || []) {
    const pos = labelPosition(doc, lb)
    if (!pos) { note('lost', lb.id, `label ${lb.id}: its position cannot be found, not written`); continue }
    if (lb.attachment) lose('label attachment (resolved position written)', lb.id)
    // Sweet Home 3D anchors the last line's baseline; OFP the block's centre
    const size = lb.size * 100, up = labelRaise(lb.text, size), a = (lb.rotation ?? 0) * Math.PI / 180
    const x = pos[0] * 100 - up * Math.sin(a), y = -pos[1] * 100 + up * Math.cos(a)
    labelEls.push(el('label', {
      id: idFor(lb.id), level: levelAttr(lb.attachment ? { level: elementLevel(doc, lb.attachment.element) } : lb), x: fmt(x), y: fmt(y), angle: lb.rotation ? rad(mod360(lb.rotation)) : undefined, color: argb(lb.style?.fill)
    }, [el('textStyle', { fontSize: fmt(size) }), el('text', {}, lb.text)]))
  }

  // ---- compass ----
  const compassEls = []
  const [first, ...more] = doc.compasses || []
  if (more.length) lose('compasses after the first', more.map(c => c.id), { kind: 'lost' })
  if (first || doc.metadata?.northAngle !== undefined) {
    if (first?.level !== undefined) lose('compass level', first.id)
    compassEls.push(el('compass', {
      x: first ? X(first.position) : '-100.0', y: first ? Y(first.position) : '50.0', diameter: first ? cm(first.size) : '100.0',
      northDirection: rad(mod360(doc.metadata?.northAngle ?? 0)), visible: first ? 'true' : 'false'
    }))
    if (doc.metadata?.northAngle === undefined) note('changed', null, 'northAngle absent (north unknown): written as 0')
  }

  // ---- what has no place in Sweet Home 3D ----
  for (const list of ['views', 'images', 'scaleBars']) if (doc[list]?.length) lose(list, doc[list].map(e => e.id), { kind: 'lost' })
  const tagged = [], styled = []
  for (const list of ['walls', 'openings', 'rooms', 'areas', 'items', 'worktops', 'shapes', 'labels', 'dimensions', 'stairs']) {
    for (const e of doc[list] || []) {
      if (e.tags?.length) tagged.push(e.id)
      if (e.style && list !== 'shapes' && list !== 'labels') styled.push(e.id)
    }
  }
  if (tagged.length) lose('tags', tagged)
  if (styled.length) lose('style', styled)
  for (const k of ['description', 'client', 'project', 'revision', 'created', 'modified', 'location']) if (doc.metadata?.[k] !== undefined) lose(`metadata.${k}`, null, { kind: 'lost' })
  if (doc.displayUnits) lose('displayUnits', null, { kind: 'lost' })

  if (boxed.length) {
    const what = 'written as the catalogue\'s plain box (no catalogue piece for their type)'
    notes.push(`items ${what}: ${boxed.join(', ')}`)
    for (const id of boxed) entries.push(entryOf('changed', id, what, what))
  }
  for (const [what, ids] of lost) notes.push(`not written: ${what}: ${ids.join(', ')}`)

  const firstLevel = levels.levels[0]
  const home = el('home', {
    version: FORMAT_VERSION, name: `${doc.metadata?.name ?? 'Untitled'}.sh3d`,
    // with levels and no selected level, Sweet Home 3D's plan shows nothing
    selectedLevel: firstLevel ? idFor(firstLevel.id) : undefined,
    wallHeight: cm(firstLevel?.height ?? 2.4)
  }, [
    ...(doc.metadata?.author ? [el('property', { name: 'Author', value: doc.metadata.author })] : []),
    ...compassEls, ...levelEls, ...pieceEls, ...wallEls, ...roomEls, ...polylineEls, ...dimensionEls, ...labelEls
  ])
  const xml = xmlDocument(home)
  return { xml, notes, entries, complete: false, warnings: [] }
}
