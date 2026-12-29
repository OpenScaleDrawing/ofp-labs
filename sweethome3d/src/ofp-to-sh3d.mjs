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
import { FACE_INSET, RIM, BOX, STAIRCASE, STAIRCASE_CLIMB, RAILING, RAILING_LENGTH, HINGED, forType, forOpening, flipsKind } from './catalogue.mjs'
import {
  levelIndex, wallById, wallCentre, cornerJoins, itemHeightUnderWorktops, joinedCentres, elementLevel, wallHeight, itemPlacement, itemHeight, itemHeightDefaulted, flattenShape,
  labelPosition, dimensionEnds, xmlId, mod360, LINE_WIDTH, alongFromStart, openingHeight, openingSill, stairFootprint, stairRise, stairParts,
  cabinetAround, BUILT_IN_NARROWER, BUILT_IN_FORWARD, faceColor
} from './ofp.mjs'
import { insideRing, worktopPieces } from './geometry.mjs'
import { fitSinks } from './sinks.mjs'
import { labelRaise } from './sh3d-to-ofp.mjs'
import { roomOutline as findOutline } from './room-outline.mjs'
import { entryOf } from './entries.mjs'

export const FORMAT_VERSION = '7400'
export const FRAME = 0.01 // how far a door or window frame reaches past its hole, m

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
const UNMOVED = 'Corner left open: the two walls are nearly parallel, or their center lines meet too far away'
const RUG_COLOR = 'FF8C4A3C' // a muted terracotta
// The catalogue's only television stands on its own foot; a wall-hung one is
// written as a box the size of the screen, in near-black.
const SCREEN_COLOR = 'FF1E1E1E'
// The catalogue dishwasher is white all over, hard to read against white units:
// one with no color of its own is shown in stainless steel gray.
const STAINLESS = 'FFB4B8BC'
// The catalogue staircase's own blond wood (its material flblonde), for the
// landings written as plain boxes beside it.
const STAIR_WOOD = 'FF92540B'
// OFP operations in words
const OPERATION_WORDS = {
  doubleActing: 'double-acting', pocket: 'pocket', slidingFace: 'barn-style sliding', folding: 'folding', rollUp: 'roll-up',
  revolving: 'revolving', topHung: 'top-hung', bottomHung: 'bottom-hung', tiltAndTurn: 'tilt-and-turn', pivot: 'pivot'
}
const words = v => OPERATION_WORDS[v] ?? v.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
const OPENING_LOSS = {
  inset: 'Where the frame sits in the wall\'s thickness is not kept; it is centered in the wall',
  insetFace: 'Which face of the wall the opening is set back from is not kept',
  revealFinish: 'The finish of the opening\'s reveals is not kept',
  leafConstruction: 'Whether the leaf is solid or open (bars you can see through) is not kept',
  openFraction: 'How far the opening stands open is not kept'
}
const LIST_LOSS = {
  views: 'Saved views are not kept',
  images: 'Images placed on the plan (such as a scanned plan to trace over) are not kept',
  scaleBars: 'Scale bars are not kept'
}
const METADATA_LOSS = {
  description: 'The file\'s description is not kept.',
  client: 'The client\'s name is not kept.',
  project: 'The project name is not kept.',
  revision: 'The revision is not kept.',
  created: 'The date the file was created is not kept.',
  modified: 'The date the file was last changed is not kept.',
  location: 'The site\'s location is not kept.'
}
const DASH = { solid: 'SOLID', dotted: 'DOT', dashed: 'DASH', dashDot: 'DASH_DOT', dashDotDot: 'DASH_DOT_DOT' }

// flipSash writes every leaf on the wrong side: a fault injected on purpose,
// so a test can show the consistency check catches it.
// A door of the catalogue's whose model can open (HINGED), with its leaves
// turned by `open` radians to its front or back: the box round it, in metres
// from the closed piece's centre (x across, z to the front, before any
// mirroring), and a transformation for each leaf. Sweet Home 3D turns the
// leaf in the model's own coordinates and then stretches the whole model to
// the piece, so each turn is written as D⁻¹RD about the hinge, D the stretch
// of the closed door: the leaf then turns rigidly at the piece's size, and the
// stretch, worked out again from the opened model's box, comes out the same.
// Null when the model has no hinges or the door is closed.
function swungOpen (catalogId, { pw, pd, open, front }) {
  const m = HINGED[catalogId]
  if (!m || !(open > 1e-9)) return null
  const leafPts = m.leaves.flatMap(l => l.outline)
  const all = [0, 1].map(k => [Math.min(m.frame[k][0], ...leafPts.map(p => p[k])), Math.max(m.frame[k][1], ...leafPts.map(p => p[k]))])
  const dx = pw / (all[0][1] - all[0][0]), dz = pd / (all[1][1] - all[1][0])
  const c0 = [(all[0][0] + all[0][1]) / 2, (all[1][0] + all[1][1]) / 2]
  const local = ([x, z]) => [dx * (x - c0[0]), dz * (z - c0[1])]
  const corners = b => [[b[0][0], b[1][0]], [b[0][1], b[1][0]], [b[0][1], b[1][1]], [b[0][0], b[1][1]]]
  const pts = corners(m.frame).map(local)
  const transformations = []
  for (const l of m.leaves) {
    // positive turns carry a left-hinged leaf's free edge to the front
    const a = (l.side === 'left' ? 1 : -1) * (front ? 1 : -1) * open
    const c = Math.cos(a), s = Math.sin(a)
    const h = local(l.pivot)
    for (const q of l.outline.map(local)) {
      const v = [q[0] - h[0], q[1] - h[1]]
      pts.push([h[0] + c * v[0] - s * v[1], h[1] + s * v[0] + c * v[1]])
    }
    const [hx, hz] = l.pivot
    const a00 = c, a02 = -s * dz / dx, a20 = s * dx / dz, a22 = c
    const tx = hx - (a00 * hx + a02 * hz), tz = hz - (a20 * hx + a22 * hz)
    // three rows of four: x, y and z, each with its translation last
    transformations.push(el('transformation', { name: l.hinge, matrix: [a00, 0, a02, tx, 0, 1, 0, 0, a20, 0, a22, tz].map(fine).join(' ') }))
  }
  const xs = pts.map(p => p[0]), zs = pts.map(p => p[1])
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), transformations }
}

export function convert (doc, { roomOutline = findOutline, flipSash = false } = {}) {
  if (!doc || typeof doc !== 'object' || typeof doc.openfloorplan !== 'string') throw new Error('not an OFP document (no "openfloorplan" version)')
  const { doc: ready, cuts, partOf, fitted, hidden } = fitSinks(doc)
  const given = doc // labels hang on the plan's own items, not on what a cabinet is cut into
  doc = ready
  const notes = [], entries = []
  // kind: 'lost', 'changed' or 'info'; id null for the file as a whole
  // Elements left out whole: they get their 'lost' entry and nothing about
  // their properties, which are not in the output either.
  const notWritten = new Set()
  // a piece added where a cabinet was cut is spoken of only as that cabinet
  const note = (kind, id, text) => {
    if (partOf.has(id)) return
    if (kind === 'lost' && id !== null) notWritten.add(id)
    notes.push(text)
    entries.push(entryOf(kind, id, text))
  }
  // Listed together in the notes as "what: a, b, c", one entry per element:
  // ids is an id or a list; suffix says more about each. Most say what an
  // element that is still written loses, so they are 'changed' (in the
  // output, but different); a whole element left out is 'lost'. `what` is
  // written for a reader who makes floor plan software, not for us.
  const lost = new Map() // "what" -> [ids, as the notes show them]
  const lose = (what, ids, { kind = 'changed', suffix } = {}) => {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(id => !(kind === 'changed' && notWritten.has(id)) && !partOf.has(id))
    if (!list.length) return
    if (!lost.has(what)) lost.set(what, [])
    for (const id of list) {
      if (kind === 'lost' && id !== null) notWritten.add(id)
      lost.get(what).push(suffix ? `${id} (${suffix})` : id)
      entries.push(entryOf(kind, id, suffix ? `${what} (${suffix})` : what, what))
    }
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
    if (x !== id) note('info', id, `Element "${id}" is written with the id "${x}": its own id is not a valid XML name, or another element has it.`)
    return x
  }
  // an id for a part of an element written as several pieces
  const partId = base => {
    let x = base, i = 1
    while (taken.has(x)) x = `${base}-${i++}`
    taken.add(x)
    return x
  }
  for (const list of ['levels', 'walls', 'openings', 'rooms', 'areas', 'items', 'worktops', 'stairs', 'floorOpenings', 'shapes', 'labels', 'dimensions']) {
    for (const e of doc[list] || []) if (e.id !== undefined) idFor(e.id)
  }
  const levelAttr = e => (levels.levels.length ? idFor(levels.of(e.level).id) : undefined)

  // ---- catalogue pieces ----
  const ref = p => ({ catalogId: p.catalogId, icon: p.icon, model: p.model })

  // ---- levels ----
  const levelEls = levels.levels.map((l, i) => {
    const below = levels.levels[i - 1]
    let floorThickness = 0.12
    if (below) {
      const gap = l.elevation - (below.elevation + below.height)
      floorThickness = Math.max(0, gap)
      if (gap < 0) note('changed', l.id, `Level "${l.id}" starts ${fmt(-gap * 100)} cm below the top of the level under it, so its floor is written with no thickness.`)
    }
    if (l.cutHeight !== undefined) lose('The height at which the level\'s plan is cut is not kept', l.id)
    if (l.footprint) lose('The level\'s footprint is not kept', l.id)
    if (l.offset && (l.offset[0] || l.offset[1])) lose('Where the level is drawn on the sheet is not kept; in 3D it stands over the level below, as its coordinates say', l.id)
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
      entries.push(entryOf('changed', end.slice(0, end.lastIndexOf(':')), `${UNMOVED} (${pair})`, UNMOVED))
    }
  }
  if (unmoved.length) {
    if (!lost.has(UNMOVED)) lost.set(UNMOVED, [])
    lost.get(UNMOVED).push(...unmoved)
  }
  if (tJunctions) note('lost', null, `${tJunctions} T-junctions, where a wall ends partway along another, are not joined: Sweet Home 3D joins walls only end to end. The walls still meet where they did.`)
  if (otherJoins) note('lost', null, `${otherJoins} wall connections to room separators are not kept: Sweet Home 3D has no room separators.`)
  if (crowded) note('lost', null, `${crowded} corner connections are not kept: Sweet Home 3D joins only two walls at a corner.`)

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
      if (w.material?.material === 'glass') lose('A glass balustrade is drawn as the catalogue\'s railing with balusters, which has no glass panel', w.id)
      else if (w.material) lose('The balustrade\'s material and color are not kept: it is the catalogue\'s railing', w.id)
      for (const side of ['leftFinish', 'rightFinish']) if (w[side]) lose(`The balustrade's ${side === 'leftFinish' ? 'left' : 'right'}-hand finish is not kept: it is the catalogue's railing`, w.id)
      if (w.connections?.length) lose('The balustrade is not joined to the walls it meets: it is a railing, which Sweet Home 3D does not join', w.id)
      // The catalogue's railing stretches with its width, posts and all, so a
      // long run is a row of railings near their own length, grouped as one.
      const n = Math.max(1, Math.round(length / RAILING_LENGTH))
      const name = w.name ?? 'Balustrade'
      const railing = (id, centre, len) => el('pieceOfFurniture', {
        id, level: levelAttr(w), name, ...ref(RAILING),
        x: X(centre), y: Y(centre), elevation: '0.0', angle: angle ? fine(angle) : undefined,
        width: cm(len), depth: cm(Math.max(c.thickness, 0.01)), height: cm(wallHeight(w, levels))
      })
      if (n === 1) railingEls.push(railing(idFor(w.id), mid, length))
      else {
        const gid = idFor(w.id)
        const at = t => [c.start[0] + (c.end[0] - c.start[0]) * t, c.start[1] + (c.end[1] - c.start[1]) * t]
        railingEls.push(el('furnitureGroup', { id: gid, level: levelAttr(w), name },
          Array.from({ length: n }, (_, k) => railing(partId(`${gid}-${k + 1}`), at((k + 0.5) / n), length / n))))
      }
      return undefined
    }
    if (w.material?.color && w.leftFinish && w.rightFinish) lose('The wall\'s own material and color are not kept, as each of its faces has a finish of its own', w.id)
    else if (w.material?.material) lose(`The wall's material is not kept${w.material.color ? '; only its color is written' : ''}`, w.id)
    for (const side of ['leftFinish', 'rightFinish']) if (w[side]?.material) lose(`The material of the wall's ${side === 'leftFinish' ? 'left' : 'right'}-hand face is not kept; only its color is written`, w.id)
    if ((w.leftWidth ?? 0) !== (w.rightWidth ?? 0)) lose('The wall is placed by its center line, so which face it was drawn along is not kept', w.id)
    return el('wall', {
      id: idFor(w.id), level: levelAttr(w),
      wallAtStart: joinTo(w, 'start'), wallAtEnd: joinTo(w, 'end'),
      xStart: X(c.start), yStart: Y(c.start), xEnd: X(c.end), yEnd: Y(c.end),
      height: cm(wallHeight(w, levels)), thickness: cm(c.thickness),
      leftSideColor: argb(faceColor(w, 'leftFinish')), rightSideColor: argb(faceColor(w, 'rightFinish'))
    })
  }).filter(Boolean)
  if (doc.separators?.length) lose('Room separators are not written, as Sweet Home 3D has none; the rooms they divide are written with their outlines', doc.separators.map(s => s.id), { kind: 'lost' })

  // ---- pieces: items and worktops ----
  const pieceEls = [...railingEls]
  for (const it of doc.items || []) {
    const place = itemPlacement(it, walls)
    if (!place) { note('lost', it.id, `Item "${it.id}" hangs on wall "${it.host.wall}", which is missing, so it is not written.`); continue }
    if (it.host && !walls.has(it.host.wall)) note('changed', it.id, `Item "${it.id}" hangs on wall "${it.host.wall}", which is missing; it is written where the file last placed it, on the lowest level.`)
    if (it.host) lose('The item is written where it hangs, but no longer moves with its wall', it.id)
    if (itemHeightDefaulted(it)) note('changed', it.id, `Item "${it.id}" has no height, so it is written ${fmt(itemHeight(it) * 100)} cm high${itemHeight({ type: it.type }) !== 0.8 ? ', a usual height for its type' : ''}.`)
    const { height: itHeight, under } = fitted.has(it.id) ? { height: it.height } : itemHeightUnderWorktops(it, doc, place)
    if (fitted.has(it.id)) lose('The sink is written as a whole unit up to the worktop\'s top, with the cabinet and the worktop cut round it, so that its bowl shows', it.id)
    const plan = fitted.get(it.id)
    if (plan && (Math.abs(plan.width - it.width) > 0.001 || Math.abs(plan.depth - it.depth) > 0.001)) lose('The sink is written at the size of the gap it stands in', it.id, { suffix: `${fmt(it.width)} × ${fmt(it.depth)} m for ${fmt(plan.width)} × ${fmt(plan.depth)} m` })
    if (hidden.includes(it.id)) lose('The worktop over the sink could not be cut round it, as it is not made of rectangles in line with it, so the bowl is hidden', it.id)
    if (under) lose('The item is cut down to the underside of the worktop over it', it.id, { suffix: `under ${under}` })
    if (it.vendor !== undefined && it.vendor !== 'sweethome3d') lose('The other software\'s catalogue piece is not kept; the item is written as the Sweet Home 3D catalogue\'s piece for its type', it.id)
    if (it.finish?.material) lose('The item\'s material is not kept; only its color is written', it.id)
    // An item read from Sweet Home 3D's default catalogue goes back as that
    // piece; any other as the catalogue's piece for its type, else a box.
    // (a door or window read with no wall is an item here, but its catalogue
    // piece is a door or window, which cannot stand as furniture)
    const own = it.extensions?.sweethome3d?.model
    const original = it.vendor === 'sweethome3d' && it.catalogId && !it.extensions?.sweethome3d?.doorOrWindow &&
      typeof own === 'string' && /^com\/eteks\/sweethome3d\/io\/resources\/.+\.obj$/.test(own)
      ? { catalogId: it.catalogId, model: own } : undefined
    if (it.vendor === 'sweethome3d' && it.catalogId && !original) note('changed', it.id, `Item "${it.id}" names the Sweet Home 3D catalogue piece "${it.catalogId}", which is not in the default catalogue; it is written as the default catalogue's piece for its type.`)
    const p = original ?? forType(it.type)
    const screenShown = !p && it.type === 'tv' && !argb(it.finish?.color)
    if (screenShown) lose('The catalogue has no wall-hung television, so it is shown as a dark box the size of the screen', it.id)
    else if (!p) lose('The catalogue has no piece for this type of item, so it is shown as a plain box of its size', it.id)
    const steelShown = it.type === 'dishwasher' && !original && !argb(it.finish?.color)
    if (steelShown) lose('The dishwasher has no color of its own, so it is shown in stainless steel gray, to stand out from white units', it.id)
    // the catalogue's box is white, as most floors are: a rug with no colour of its own gets one
    const rugShown = !p && it.type === 'rug' && !argb(it.finish?.color)
    if (rugShown) lose('The rug has no color of its own, so it is shown in terracotta, to stand out from the floor', it.id)
    // an appliance in a cabinet's footprint: a little narrower, and a little
    // forward of the cabinet's front (at rotation 0 an item faces down the page)
    const cabinet = cabinetAround(it, doc, walls)
    let at = place.position, width = it.width
    if (cabinet && it.width > 2 * BUILT_IN_NARROWER) {
      const r = place.rotation * Math.PI / 180
      // the model's own face may lie behind its box's front: bring that face, not the box, forward
      const forward = BUILT_IN_FORWARD + (FACE_INSET[(original ?? p)?.catalogId] ?? 0) * it.depth
      at = [at[0] - Math.sin(r) * forward, at[1] - Math.cos(r) * forward]
      width = it.width - BUILT_IN_NARROWER
      lose(`The appliance stands in a cabinet, so it is written ${Math.round(BUILT_IN_NARROWER * 100)} cm narrower and with its front ${Math.round(BUILT_IN_FORWARD * 1000)} mm in front of the cabinet, so their faces do not flicker into each other`, it.id, { suffix: `in ${partOf.get(cabinet) ?? cabinet}` })
    }
    pieceEls.push(el('pieceOfFurniture', {
      id: idFor(it.id), level: levelAttr(it.host ? walls.get(it.host.wall) ?? {} : it), name: it.name ?? it.type ?? 'Item',
      ...(original ? { catalogId: original.catalogId, model: original.model } : ref(p ?? BOX)),
      x: X(at), y: Y(at), elevation: cm(it.elevation ?? 0), angle: place.rotation ? rad(place.rotation) : undefined,
      width: cm(width), depth: cm(it.depth), height: cm(itHeight / (RIM[(original ?? p)?.catalogId] ?? 1)),
      modelMirrored: it.mirror ? 'true' : undefined, color: argb(it.finish?.color) ?? (rugShown ? RUG_COLOR : screenShown ? SCREEN_COLOR : steelShown ? STAINLESS : undefined),
      // a stair read from Sweet Home 3D keeps its cut-out in its extension
      staircaseCutOutShape: typeof it.extensions?.sweethome3d?.staircaseCutOutShape === 'string' ? it.extensions.sweethome3d.staircaseCutOutShape : undefined
    }))
  }
  for (const wt of doc.worktops || []) {
    const top = wt.elevation ?? 0.9, t = wt.thickness ?? 0.03
    const { rects, exact } = worktopPieces(wt.polygon.outer, cuts.get(wt.id))
    if (!rects.length) { lose('The worktop is no bigger than the sink set in it, whose unit has its own, so it is not written', wt.id, { kind: 'lost' }); continue }
    if (!exact) lose('The worktop is written as a plain box over the rectangle around its outline; read back into OFP, it is an item', wt.id)
    else if (rects.length > 1) lose(`The worktop is written as ${rects.length} plain boxes side by side, one for each rectangle of its outline; read back into OFP, they are ${rects.length} items`, wt.id)
    else lose('The worktop is written as a plain box; read back into OFP, it is an item', wt.id)
    rects.forEach((r, k) => pieceEls.push(el('pieceOfFurniture', {
      id: k === 0 ? idFor(wt.id) : partId(`${wt.id}-${k + 1}`), level: levelAttr(wt), name: wt.name ?? 'Worktop',
      x: X(r.centre), y: Y(r.centre), elevation: cm(top - t), angle: r.rotation ? rad(r.rotation) : undefined,
      ...ref(BOX), width: cm(r.width), depth: cm(r.depth), height: cm(t), color: argb(wt.finish?.color)
    })))
  }

  // ---- openings: a doorOrWindow centred in its wall, turned to it ----
  // The piece's x axis runs along the wall from start to end, so its front
  // (local +y, where a sash at yAxis 1 opens to) is the wall's right side.
  const SASH_OPS = new Set(['swing', 'sideHung'])
  for (const op of doc.openings || []) {
    const w = walls.get(op.wall)
    if (!w) { note('lost', op.id, `Opening "${op.id}" is in wall "${op.wall}", which is missing, so it is not written.`); continue }
    const c = wallCentre(w)
    const centre = [c.start[0] + c.dir[0] * alongFromStart(op, c.length), c.start[1] + c.dir[1] * alongFromStart(op, c.length)]
    const height = openingHeight(op, w, levels), sill = openingSill(op)
    const isWindow = op.kind === 'window', isDoorway = op.kind === 'doorway'
    const operation = isDoorway ? undefined : op.operation ?? (isWindow ? 'fixed' : 'swing')
    const keptOps = isWindow ? ['fixed', 'sideHung', 'sliding', 'verticalSliding'] : ['swing', 'sliding', 'verticalSliding']
    if (operation && !keptOps.includes(operation)) lose(`Sweet Home 3D's catalogue has no ${words(operation)} ${isWindow ? 'window' : 'door'}, so it is shown with no opening leaf (read back into OFP, it is ${isWindow ? 'fixed' : 'a swinging door'})`, op.id)
    if (op.kind === 'gate') lose('The gate is written as a door', op.id)
    if (op.anchor === 'end') lose('The opening stays where it is, but its position is measured from the start of its wall, not the end', op.id)
    for (const k of ['inset', 'insetFace', 'revealFinish', 'leafConstruction', 'openFraction']) if (op[k] !== undefined) lose(OPENING_LOSS[k], op.id)
    const piece = forOpening(op.kind, operation, op.leaves, op.glazed === true)
    const glassy = piece.catalogId === 'eTeks#frenchWindow85x200' || piece.catalogId === 'eTeks#doubleFrenchWindow126x200' || piece.catalogId === 'eTeks#sliderWindow126x200'
    // the reader tells door from window by the piece and the floor: say so where that turns this one into the other
    if (flipsKind(op, piece, sill, SASH_OPS.has(operation))) {
      lose(isWindow
        ? 'The window starts at the floor and is drawn as the catalogue\'s slider window, which is also used for sliding doors, so read back into OFP it is a sliding door'
        : 'The door does not start at the floor and is drawn as a catalogue French or slider window, so read back into OFP it is a window', op.id)
    }
    if (!isWindow && !isDoorway && op.glazed === true && !glassy) lose('The catalogue has no glazed door that opens this way, so the door is shown solid', op.id)
    if (!isWindow && !isDoorway && op.glazed !== true && glassy) lose('The door is shown glazed: the catalogue has no solid door of more than two leaves, and its double French window is glazed', op.id)
    if (!isWindow && !isDoorway && operation === 'sliding' && op.glazed !== true) lose('The solid sliding door is shown as the catalogue\'s door; nothing in the file says it slides, so read back into OFP it is a swinging door', op.id)
    if (op.finish?.material) lose('The opening\'s material is not kept; only its color is written', op.id)
    if (!SASH_OPS.has(operation) && operation && (op.hingeEnd || op.swingSide || op.leaves > 1)) lose('The opening\'s hinge side, opening side and number of leaves are not kept, as it is shown with no swinging leaf', op.id)
    // The name is for people; the reader works from the catalogue piece and
    // whether the hole starts at the floor.
    const name = isDoorway ? 'Door frame'
      : isWindow ? { sliding: 'Slider window', verticalSliding: 'Double-hung window', sideHung: 'Window', fixed: 'Fixed window' }[operation] ?? 'Window'
        : { sliding: 'Sliding door', verticalSliding: 'Hung garage door' }[operation] ?? (op.kind === 'gate' ? 'Gate' : 'Door')
    let cutOutShape = 'M0,0 v1 h1 v-1 z'
    if (op.shape === 'arched') {
      // a half-ellipse head of rise b over a straight part a, in the unit square
      const b = Math.min(1, (op.archRise ?? op.width / 2) / height), a = 1 - b
      cutOutShape = a > 1e-9 ? `M0,1 v-${fine(a)} a0.5,${fine(b)} 0 1,1 1,0 v${fine(a)} z` : `M0,1 a0.5,${fine(b)} 0 1,1 1,0 z`
      if (Math.abs((op.archRise ?? op.width / 2) - op.width / 2) > 1e-9) note('changed', op.id, `The arch of opening "${op.id}" is drawn as half an ellipse; in OFP it is a circular arc through the same three points.`)
    }
    // The piece is the hole plus FRAME on each side, above, below a window,
    // and in front of and behind the wall: the frame's outer faces then lie
    // inside the wall or clear of it, never in the plane of a reveal or a
    // wall face. wallLeft, wallWidth, wallTop, wallHeight, wallDistance and
    // wallThickness say where the hole is within it.
    const thickness = Math.max(c.thickness, 0.01)
    const below = sill >= FRAME ? FRAME : 0
    const pw = op.width + 2 * FRAME, ph = height + FRAME + below, pd = thickness + 2 * FRAME
    // Leaves, in the piece's own frame before any mirroring, in metres from
    // its centre: x along the wall from its start, z out to its front (the
    // wall's right side). A door of one leaf is the catalogue's door, whose
    // hinges are on its left: hinged at the end, it is mirrored.
    const sashSpecs = []
    let mirrored = false
    const front = ((op.swingSide ?? 'left') === 'right') !== (flipSash === true)
    const open = (isWindow ? 90 : op.openAngle ?? 90) * Math.PI / 180
    if (SASH_OPS.has(operation)) {
      const n = Math.max(1, Math.round(op.leaves ?? 1))
      const hingeAtStart = (op.hingeEnd ?? 'start') === 'start'
      if (n === 1 && !isWindow) mirrored = !hingeAtStart
      for (let k = 0; k < n; k++) {
        // the first leaf is hinged at hingeEnd's jamb; a pair opens from both jambs
        const atStart = n === 1 && !isWindow ? true : n === 2 ? (k === 0) === hingeAtStart : hingeAtStart
        // hinges at the hole's jambs, not the frame's outer edge
        const along = n === 2 ? (atStart ? 0 : op.width) : atStart ? k * op.width / n : op.width - k * op.width / n
        sashSpecs.push({
          x: -op.width / 2 + along, z: front ? thickness / 2 : -thickness / 2, width: op.width / n,
          startAngle: atStart ? 0 : Math.PI, endAngle: atStart ? (front ? -open : open) : (front ? Math.PI + open : Math.PI - open)
        })
      }
    }
    let angle = Math.atan2(-c.dir[1], c.dir[0])
    if (angle < 0) angle += 2 * Math.PI
    const right = [c.dir[1], -c.dir[0]]
    // A swinging door is written open by its openAngle, where the catalogue's
    // model can open (HINGED): the leaf turned on its hinges, and the piece as
    // big as the door with its leaf open, as Sweet Home 3D sizes it.
    const canOpen = operation === 'swing' && !isWindow && !isDoorway
    const doorEl = (id, at, pwX, holeW, specs, mirror) => {
      const opened = canOpen ? swungOpen(piece.catalogId, { pw: pwX, pd, open, front }) : null
      const box = opened ?? { minX: -pwX / 2, maxX: pwX / 2, minZ: -pd / 2, maxZ: pd / 2, transformations: [] }
      const W = box.maxX - box.minX, D = box.maxZ - box.minZ
      const ox = (box.minX + box.maxX) / 2 * (mirror ? -1 : 1), oz = (box.minZ + box.maxZ) / 2
      const where = [at[0] + c.dir[0] * ox + right[0] * oz, at[1] + c.dir[1] * ox + right[1] * oz]
      return el('doorOrWindow', {
        id, level: levelAttr(w), name,
        x: X(where), y: Y(where), elevation: cm(sill - below), angle: fine(angle),
        width: cm(W), depth: cm(D), height: cm(ph),
        wallWidth: fine(holeW / W), wallLeft: fine((-holeW / 2 - box.minX) / W), wallHeight: fine(height / ph), wallTop: fine(FRAME / ph),
        ...ref(piece), modelMirrored: mirror ? 'true' : undefined,
        color: argb(op.finish?.color), wallThickness: fine(thickness / D), wallDistance: fine((-thickness / 2 - box.minZ) / D), cutOutShape, wallCutOutOnBothSides: 'true', boundToWall: 'true'
      }, [
        ...specs.map(sp => el('sash', { xAxis: fine((sp.x - box.minX) / W), yAxis: fine((sp.z - box.minZ) / D), width: fine(sp.width / W), startAngle: fine(sp.startAngle), endAngle: fine(sp.endAngle) })),
        ...box.transformations
      ])
    }
    // A solid pair of swinging leaves: two of the catalogue's doors side by
    // side, one leaf wide each, the one at the end jamb mirrored so that both
    // hinge at the outer jambs; grouped under the opening's id.
    if (canOpen && Math.round(op.leaves ?? 1) === 2 && op.glazed !== true) {
      const hw = op.width / 2, pwk = hw + 2 * FRAME
      const gid = idFor(op.id)
      const leaf = (atStart, k) => {
        const at = [centre[0] + c.dir[0] * (atStart ? -hw / 2 : hw / 2), centre[1] + c.dir[1] * (atStart ? -hw / 2 : hw / 2)]
        const spec = { x: -hw / 2, z: front ? thickness / 2 : -thickness / 2, width: hw, startAngle: 0, endAngle: front ? -open : open }
        return doorEl(partId(`${gid}-leaf-${k}`), at, pwk, hw, [spec], !atStart)
      }
      // the leaf at hingeEnd's jamb first, as a two-leaf piece lists it
      const atStartFirst = (op.hingeEnd ?? 'start') === 'start'
      pieceEls.push(el('furnitureGroup', { id: gid, level: levelAttr(w), name: 'Double door' }, [leaf(atStartFirst, 1), leaf(!atStartFirst, 2)]))
      continue
    }
    pieceEls.push(doorEl(idFor(op.id), centre, pw, op.width, sashSpecs, mirrored))
  }

  // ---- stairs: the catalogue's staircase for each flight, a box for each landing ----
  // A stair of one flight is one piece; any other is a group of pieces, one
  // per segment. Each flight's staircase climbs its own risers, and its
  // handrail is put on the side away from a wall (else on the inside of the
  // stair's first turn). The top flight carries the floor opening as its
  // cut-out, in its own frame.
  const linked = new Set()
  const solidWalls = (doc.walls || []).filter(w => w.construction !== 'open').map(w => {
    const c = wallCentre(w), lw = w.leftWidth ?? 0, rw = w.rightWidth ?? 0
    const dx = w.end[0] - w.start[0], dy = w.end[1] - w.start[1], L = Math.hypot(dx, dy)
    if (!L) return null
    const left = [-dy / L, dx / L], at = (p, k) => [p[0] + left[0] * k, p[1] + left[1] * k]
    const bottom = levels.levels.length ? levels.of(w.level).elevation : 0
    return { ring: [at(w.start, lw), at(w.end, lw), at(w.end, -rw), at(w.start, -rw)], bottom, top: bottom + wallHeight(w, levels), c }
  }).filter(Boolean)
  // how much of one long side of a box (side 1: right of travel, -1: left)
  // has a wall just beyond it, between heights lo and hi
  const wallAlong = (part, side, lo, hi) => {
    const th = part.rotation * Math.PI / 180, u = [Math.sin(th), Math.cos(th)], r = [Math.cos(th), -Math.sin(th)]
    const near = solidWalls.filter(w => w.bottom < hi && w.top > lo)
    let hits = 0
    for (const t of [-0.4, -0.2, 0, 0.2, 0.4]) {
      const p = [part.centre[0] + u[0] * t * part.depth + r[0] * side * (part.width / 2 + 0.06), part.centre[1] + u[1] * t * part.depth + r[1] * side * (part.width / 2 + 0.06)]
      if (near.some(w => insideRing(p, w.ring))) hits++
    }
    return hits / 5
  }
  for (const st of doc.stairs || []) {
    const fp = stairFootprint(st)
    if (!fp) { note('lost', st.id, `Staircase "${st.id}" has no segments, so it is not written.`); continue }
    const { rise, base, from } = stairRise(st, levels)
    const height = rise ?? (from?.height ?? 2.4)
    if (rise === null) note('changed', st.id, `Staircase "${st.id}" gives no rise (no "to" level and no "rise"), so it is written ${fmt(height * 100)} cm high.`)
    if (typeof st.from === 'object') note('changed', st.id, `Staircase "${st.id}" starts on a landing of another staircase; it is written from the floor of its own level.`)
    if (st.treadFinish) lose('The finish of the stair\'s treads is not kept', st.id)
    const parts = stairParts(st)
    const risers = parts.reduce((n, p) => n + p.risers, 0)
    const perRiser = risers ? height / risers : 0
    const flights = parts.filter(p => p.type === 'flight' && p.risers > 0)
    lose(parts.length > 1
      ? 'The staircase is written as a group: the catalogue\'s staircase for each flight, with its own 12 steps whatever the number of risers, and a plain box for each landing. Read back into OFP, it is an item and a floor opening'
      : 'The staircase shows the catalogue staircase\'s own 12 steps, whatever its number of risers. Read back into OFP, it is an item and a floor opening', st.id)
    if (parts.some(p => p.type === 'winder')) lose('The staircase\'s winders are written as flat landings', st.id)
    if (parts.some(p => p.turn && Math.abs(p.angle - 90) > 1e-9)) lose('A turn of other than 90 degrees is written as a landing over the rectangle around it', st.id)
    const firstTurn = parts.find(p => p.turn)?.turn
    const bottom = (from?.elevation ?? 0) + base
    const carrier = flights.at(-1) ?? parts.at(-1)
    // the floor opening, in the top piece's frame
    const holes = (doc.floorOpenings || []).filter(f => f.stair === st.id)
    if (holes.length > 1) note('changed', st.id, `Staircase "${st.id}" has ${holes.length} floor openings; only "${holes[0].id}" is cut in the floor above.`)
    if (holes.length) {
      linked.add(holes[0].id)
      // beyond the staircase's own footprint (in its frame, or round it)
      const a = fp.rotation * Math.PI / 180, u = [Math.sin(a), Math.cos(a)], r = [Math.cos(a), -Math.sin(a)]
      const beyond = holes[0].polygon.outer.some(p => {
        const dx = p[0] - fp.centre[0], dy = p[1] - fp.centre[1]
        return Math.abs(dx * r[0] + dy * r[1]) > fp.width / 2 + 1e-6 || Math.abs(dx * u[0] + dy * u[1]) > fp.depth / 2 + 1e-6
      })
      if (beyond) note('info', holes[0].id, `Floor opening "${holes[0].id}" reaches beyond staircase "${st.id}"; it is still cut, as the staircase's cut-out.`)
    }
    else note('info', st.id, `No floor opening names staircase "${st.id}", so it cuts no hole in the floor above.`)
    const pieceFor = (part, id) => {
      const isFlight = part.type === 'flight' && part.risers > 0
      const lo = part.risersBefore * perRiser, climb = part.risers * perRiser
      let mirrored = false
      if (isFlight) {
        const right = wallAlong(part, 1, bottom + lo, bottom + lo + climb + 1), left = wallAlong(part, -1, bottom + lo, bottom + lo + climb + 1)
        mirrored = right > left || (right === left && firstTurn === 'left')
      }
      const cx = part.centre[0] * 100, cy = -part.centre[1] * 100, a = part.rotation * Math.PI / 180
      const wcm = part.width * 100, dcm = part.depth * 100
      let cut
      if (part === carrier && holes.length) {
        const uv = holes[0].polygon.outer.map(p => {
          const dx = p[0] * 100 - cx, dy = -p[1] * 100 - cy
          const u = (dx * Math.cos(a) + dy * Math.sin(a)) / wcm + 0.5, v = (-dx * Math.sin(a) + dy * Math.cos(a)) / dcm + 0.5
          // Sweet Home 3D mirrors the cut-out with the model
          return [mirrored ? 1 - u : u, v]
        })
        if (holes[0].polygon.holes?.length) lose('Islands left inside the floor opening are cut away with it', holes[0].id)
        cut = 'M' + uv.map(([u, v]) => `${fine(u)},${fine(v)}`).join(' L') + ' z'
      }
      return el('pieceOfFurniture', {
        id, level: from ? idFor(from.id) : levelAttr({}), name: st.name ?? 'Staircase',
        x: fmt(cx), y: fmt(cy), elevation: cm(base + (isFlight ? lo : 0)), angle: part.rotation ? fine(a) : undefined,
        ...ref(isFlight ? STAIRCASE : BOX), width: fmt(wcm), depth: fmt(dcm),
        // a flight's steps reach its top; a landing is solid down to the stair's foot
        height: cm(isFlight ? climb / STAIRCASE_CLIMB : Math.max(lo + climb, 0.01)),
        modelMirrored: mirrored ? 'true' : undefined, color: argb(st.finish?.color) ?? (isFlight ? undefined : STAIR_WOOD), staircaseCutOutShape: cut
      })
    }
    if (parts.length === 1) pieceEls.push(pieceFor(parts[0], idFor(st.id)))
    else {
      const gid = idFor(st.id)
      let k = 0
      pieceEls.push(el('furnitureGroup', { id: gid, level: from ? idFor(from.id) : levelAttr({}), name: st.name ?? 'Staircase' },
        parts.map(p => pieceFor(p, partId(`${gid}-${p.type}-${++k}`)))))
    }
  }
  for (const f of doc.floorOpenings || []) {
    if (linked.has(f.id)) continue
    if (f.stair && (doc.stairs || []).some(s => s.id === f.stair)) continue
    if ((doc.items || []).some(i => i.extensions?.sweethome3d?.staircaseCutOutShape)) note('lost', f.id, `Floor opening "${f.id}" belongs to no staircase, so it is not written itself; a staircase read from Sweet Home 3D may cut it again.`)
    else lose('The floor opening is not written: it belongs to no staircase, and Sweet Home 3D cuts a floor only where a staircase passes through it', f.id, { kind: 'lost' })
  }

  // ---- rooms and areas ----
  const roomEls = []
  const ringPoints = ring => ring.map(p => el('point', { x: X(p), y: Y(p) }))
  for (const r of doc.rooms || []) {
    let ring = r.derived?.polygon?.outer
    if (!ring && roomOutline) {
      const found = roomOutline(r, doc)
      if (found.ring) ring = found.ring
      else note('lost', r.id, `Room "${r.id}" is not written: ${found.reason}.`)
    } else if (!ring) note('lost', r.id, `Room "${r.id}" is not written: the file does not store its outline.`)
    if (!ring) continue
    if (r.use) lose('What the room is used for is not kept; its name is', r.id)
    if (r.floorFinish?.material) lose('The floor\'s material is not kept; only its color is written', r.id)
    const xs = ring.map(p => p[0] * 100), ys = ring.map(p => -p[1] * 100)
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
    roomEls.push(el('room', {
      id: idFor(r.id), level: levelAttr(r), name: r.name ?? 'Room',
      nameXOffset: fmt(r.point[0] * 100 - cx), nameYOffset: fmt(-r.point[1] * 100 - cy),
      floorColor: argb(r.floorFinish?.color)
    }, ringPoints(ring)))
    if (r.name === undefined) note('changed', r.id, `Room "${r.id}" has no name, so it is named "Room" (a room with no name would read back into OFP as an area).`)
  }
  for (const a of doc.areas || []) {
    if (a.polygon.holes?.length) lose('Holes in the area are not kept', a.id)
    if (a.name !== undefined) lose('The area\'s name is not kept (a named area would read back into OFP as a room)', a.id)
    if (a.floorFinish?.material) lose('The floor\'s material is not kept; only its color is written', a.id)
    roomEls.push(el('room', { id: idFor(a.id), level: levelAttr(a), floorColor: argb(a.floorFinish?.color) }, ringPoints(a.polygon.outer)))
  }

  // ---- shapes, dimensions, labels ----
  const polylineEls = []
  for (const s of doc.shapes || []) {
    const flat = flattenShape(s)
    if (!flat) { note('lost', s.id, `Shape "${s.id}" is of a kind ("${s.kind}") this converter does not know, so it is not written.`); continue }
    if (s.kind === 'ellipse' || s.kind === 'curve') lose(`The ${s.kind} is drawn with short straight lines`, s.id)
    if (s.kind === 'polygon' && s.holes?.length) lose('Holes in the shape are not kept', s.id)
    if (s.style?.fill) lose('The shape\'s fill is not kept; Sweet Home 3D draws its outline only', s.id)
    if (s.name !== undefined) lose('The shape\'s name is not kept', s.id)
    const dash = s.style?.dash ?? 'solid'
    if (!DASH[dash]) lose(`Sweet Home 3D has no "${dash}" line, so it is drawn solid`, s.id)
    polylineEls.push(el('polyline', {
      id: idFor(s.id), level: levelAttr(s), thickness: cm(s.style?.width ?? LINE_WIDTH),
      dashStyle: DASH[dash] ?? 'SOLID', color: argb(s.style?.stroke), closedPath: flat.closed ? 'true' : undefined
    }, ringPoints(flat.points)))
  }
  const dimensionEls = []
  for (const d of doc.dimensions || []) {
    const ends = dimensionEnds(doc, d)
    if (!ends) { note('lost', d.id, `Dimension "${d.id}" measures something that cannot be found, so it is not written.`); continue }
    if (d.of) lose('The dimension is written where it is, but no longer follows the wall it measures', d.id)
    dimensionEls.push(el('dimensionLine', {
      id: idFor(d.id), level: levelAttr(d.of ? walls.get(d.of.element) ?? d : d),
      xStart: X(ends.from), yStart: Y(ends.from), xEnd: X(ends.to), yEnd: Y(ends.to),
      offset: fmt(-(d.offset ?? 0) * 100) // Sweet Home 3D's positive offset is to the right on screen
    }))
  }
  const labelEls = []
  for (const lb of doc.labels || []) {
    const pos = labelPosition(given, lb)
    if (!pos) { note('lost', lb.id, `Label "${lb.id}" is attached to something that cannot be found, so it is not written.`); continue }
    if (lb.attachment) lose('The label is written where it is, but no longer moves with what it is attached to', lb.id)
    // Sweet Home 3D anchors the last line's baseline; OFP the block's centre
    const size = lb.size * 100, up = labelRaise(lb.text, size), a = (lb.rotation ?? 0) * Math.PI / 180
    const x = pos[0] * 100 - up * Math.sin(a), y = -pos[1] * 100 + up * Math.cos(a)
    labelEls.push(el('label', {
      id: idFor(lb.id), level: levelAttr(lb.attachment ? { level: elementLevel(given, lb.attachment.element) } : lb), x: fmt(x), y: fmt(y), angle: lb.rotation ? rad(mod360(lb.rotation)) : undefined, color: argb(lb.style?.fill)
    }, [el('textStyle', { fontSize: fmt(size) }), el('text', {}, lb.text)]))
  }

  // ---- compass ----
  const compassEls = []
  const [first, ...more] = doc.compasses || []
  if (more.length) lose('Only the first compass is written: Sweet Home 3D has one per file', more.map(c => c.id), { kind: 'lost' })
  if (first || doc.metadata?.northAngle !== undefined) {
    if (first?.level !== undefined) lose('The compass is shown on every level, not only its own', first.id)
    compassEls.push(el('compass', {
      x: first ? X(first.position) : '-100.0', y: first ? Y(first.position) : '50.0', diameter: first ? cm(first.size) : '100.0',
      northDirection: rad(mod360(doc.metadata?.northAngle ?? 0)), visible: first ? 'true' : 'false'
    }))
    if (doc.metadata?.northAngle === undefined) note('changed', null, 'The file does not say which way north is, so north is written as straight up the page.')
  }

  // ---- what has no place in Sweet Home 3D ----
  for (const list of ['views', 'images', 'scaleBars']) if (doc[list]?.length) lose(LIST_LOSS[list], doc[list].map(e => e.id), { kind: 'lost' })
  const tagged = [], styled = []
  for (const list of ['walls', 'openings', 'rooms', 'areas', 'items', 'worktops', 'shapes', 'labels', 'dimensions', 'stairs']) {
    for (const e of doc[list] || []) {
      if (e.tags?.length) tagged.push(e.id)
      if (e.style && list !== 'shapes' && list !== 'labels') styled.push(e.id)
    }
  }
  if (tagged.length) lose('Tags are not kept', tagged)
  if (styled.length) lose('How the element is drawn on plan (its style) is not kept', styled)
  for (const k of ['description', 'client', 'project', 'revision', 'created', 'modified', 'location']) if (doc.metadata?.[k] !== undefined) note('lost', null, METADATA_LOSS[k])
  if (doc.displayUnits) note('lost', null, 'The units the file prefers to show measurements in are not kept: Sweet Home 3D uses its own unit setting.')

  for (const [what, ids] of lost) notes.push(`${what}: ${ids.join(', ')}`)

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
