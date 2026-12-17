// OpenFloorPlan 0.0.1 -> Sweet Home 3D.
//
// convert(doc) returns { xml, entries, notes }: the Home.xml text, the zip
// entries of a .sh3d (Home.xml first, then one generated model per kind of
// piece used), and a list of what was approximated or left out.
//
// The .sh3d holds Home.xml and the models only: no serialised Home entry, no
// ContentDigests, no icons. Absent OFP values take the spec's defaults before
// anything is written.

import { el, xmlDocument } from './xml.mjs'
import * as models from './models.mjs'
import {
  levelIndex, wallById, wallCentre, wallHeight, itemPlacement, itemHeight, itemHeightDefaulted, flattenShape,
  labelPosition, dimensionEnds, xmlId, mod360, LINE_WIDTH
} from './ofp.mjs'
import { labelRaise } from './sh3d-to-ofp.mjs'

export const FORMAT_VERSION = '7400'

const fmt = v => {
  const r = Math.round(v * 10000) / 10000 + 0
  return Number.isInteger(r) ? r.toFixed(1) : String(r)
}
const cm = v => fmt(v * 100)
const X = p => fmt(p[0] * 100)
const Y = p => fmt(-p[1] * 100)
const rad = d => fmt(d * Math.PI / 180)
const argb = c => {
  if (typeof c !== 'string') return undefined
  let h = c.replace(/^#/, '')
  if (h.length === 3) h = h.split('').map(x => x + x).join('')
  return /^[0-9a-fA-F]{6}$/.test(h) ? 'FF' + h.toUpperCase() : undefined
}
const DASH = { solid: 'SOLID', dotted: 'DOT', dashed: 'DASH', dashDot: 'DASH_DOT', dashDotDot: 'DASH_DOT_DOT' }

export function convert (doc, { roomOutline } = {}) {
  if (!doc || typeof doc !== 'object' || typeof doc.openfloorplan !== 'string') throw new Error('not an OFP document (no "openfloorplan" version)')
  const notes = []
  const lost = new Map() // "what" -> [ids]
  const lose = (what, id) => {
    if (!lost.has(what)) lost.set(what, [])
    lost.get(what).push(id)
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
    if (x !== id) notes.push(`id "${id}" written as "${x}" (not a valid XML name, or taken)`)
    return x
  }
  for (const list of ['levels', 'walls', 'openings', 'rooms', 'areas', 'items', 'worktops', 'stairs', 'floorOpenings', 'shapes', 'labels', 'dimensions']) {
    for (const e of doc[list] || []) if (e.id !== undefined) idFor(e.id)
  }
  const levelAttr = e => (levels.levels.length ? idFor(levels.of(e.level).id) : undefined)

  // ---- models: generated once per kind used ----
  const modelEntries = new Map()
  const model = (name, make) => {
    if (!modelEntries.has(name)) modelEntries.set(name, make())
    return name
  }

  // ---- levels ----
  const levelEls = levels.levels.map((l, i) => {
    const below = levels.levels[i - 1]
    let floorThickness = 0.12
    if (below) {
      const gap = l.elevation - (below.elevation + below.height)
      floorThickness = Math.max(0, gap)
      if (gap < 0) notes.push(`level ${l.id}: starts ${fmt(-gap * 100)} cm below the top of the level under it; floor thickness written as 0`)
    }
    if (l.cutHeight !== undefined) lose('level cutHeight', l.id)
    if (l.footprint) lose('level footprint', l.id)
    if (l.offset && (l.offset[0] || l.offset[1])) lose('level offset (sheet placement; coordinates stay level-local)', l.id)
    return el('level', { id: idFor(l.id), name: l.name ?? l.id, elevation: cm(l.elevation), floorThickness: cm(floorThickness), height: cm(l.height), elevationIndex: String(i) })
  })

  // ---- walls ----
  // Corner joins: each corner connection becomes wallAtStart / wallAtEnd on
  // both walls (Sweet Home 3D joins two walls only when each names the other).
  const join = new Map() // "wallId:start|end" -> { wall, end }
  let tJunctions = 0, otherJoins = 0, crowded = 0
  for (const w of doc.walls || []) {
    for (const c of w.connections || []) {
      if (!walls.has(c.to)) { otherJoins++; continue }
      if (!c.toEnd) { tJunctions++; continue }
      const a = `${w.id}:${c.at}`, b = `${c.to}:${c.toEnd}`
      const fromA = join.get(a), fromB = join.get(b)
      if ((fromA && !(fromA.wall === c.to && fromA.end === c.toEnd)) || (fromB && !(fromB.wall === w.id && fromB.end === c.at))) { crowded++; continue }
      join.set(a, { wall: c.to, end: c.toEnd })
      join.set(b, { wall: w.id, end: c.at })
    }
  }
  if (tJunctions) lose('T-junction connections (coordinates kept)', `${tJunctions}`)
  if (otherJoins) lose('connections to separators', `${otherJoins}`)
  if (crowded) notes.push(`${crowded} corner connections not written: Sweet Home 3D joins only two walls at an end`)

  const wallEls = (doc.walls || []).map(w => {
    const c = wallCentre(w)
    if (w.construction === 'open') lose('wall construction "open" (written solid)', w.id)
    if (w.material) lose('wall material', w.id)
    for (const side of ['leftFinish', 'rightFinish']) if (w[side]?.material) lose(`wall ${side}.material`, w.id)
    if ((w.leftWidth ?? 0) !== (w.rightWidth ?? 0)) lose('wall reference line side (written centred)', w.id)
    return el('wall', {
      id: idFor(w.id), level: levelAttr(w),
      wallAtStart: join.has(`${w.id}:start`) ? idFor(join.get(`${w.id}:start`).wall) : undefined,
      wallAtEnd: join.has(`${w.id}:end`) ? idFor(join.get(`${w.id}:end`).wall) : undefined,
      xStart: X(c.start), yStart: Y(c.start), xEnd: X(c.end), yEnd: Y(c.end),
      height: cm(wallHeight(w, levels)), thickness: cm(c.thickness),
      leftSideColor: argb(w.leftFinish?.color), rightSideColor: argb(w.rightFinish?.color)
    })
  })
  if (doc.separators?.length) lose('separators (they bound rooms only)', doc.separators.map(s => s.id).join(', '))

  // ---- pieces: items and worktops ----
  const pieceEls = []
  const box = () => model('box.obj', models.box)
  for (const it of doc.items || []) {
    const place = itemPlacement(it, walls)
    if (!place) { notes.push(`item ${it.id}: hosted on a missing wall, not written`); continue }
    if (it.host) lose('item host (resolved position written)', it.id)
    if (itemHeightDefaulted(it)) notes.push(`item ${it.id}: no height, written ${fmt(itemHeight(it) * 100)} cm`)
    if (it.vendor !== undefined && it.vendor !== 'sweethome3d') lose('item vendor and catalogId of other vendors', it.id)
    if (it.finish?.material) lose('item finish.material', it.id)
    pieceEls.push(el('pieceOfFurniture', {
      id: idFor(it.id), level: levelAttr(it.host ? walls.get(it.host.wall) : it), name: it.name ?? it.type ?? 'Item',
      catalogId: it.vendor === 'sweethome3d' ? it.catalogId : undefined,
      x: X(place.position), y: Y(place.position), elevation: cm(it.elevation ?? 0), angle: place.rotation ? rad(place.rotation) : undefined,
      width: cm(it.width), depth: cm(it.depth), height: cm(itemHeight(it)),
      model: box(), modelMirrored: it.mirror ? 'true' : undefined, color: argb(it.finish?.color)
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
      width: cm(maxX - minX), depth: cm(maxY - minY), height: cm(t), model: box(), color: argb(wt.finish?.color)
    }))
  }

  // ---- rooms and areas ----
  const roomEls = []
  const ringPoints = ring => ring.map(p => el('point', { x: X(p), y: Y(p) }))
  for (const r of doc.rooms || []) {
    let ring = r.derived?.polygon?.outer
    if (!ring && roomOutline) {
      const found = roomOutline(r, doc)
      if (found.ring) ring = found.ring
      else notes.push(`room ${r.id}: ${found.reason}; not written`)
    } else if (!ring) notes.push(`room ${r.id}: no derived.polygon and no outline finder; not written`)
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
    if (r.name === undefined) notes.push(`room ${r.id}: no name, written as "Room" (a room with no name reads back as an area)`)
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
    if (!flat) { notes.push(`shape ${s.id}: kind "${s.kind}" not written`); continue }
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
    if (!ends) { notes.push(`dimension ${d.id}: its ends cannot be found, not written`); continue }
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
    if (!pos) { notes.push(`label ${lb.id}: its position cannot be found, not written`); continue }
    if (lb.attachment) lose('label attachment (resolved position written)', lb.id)
    // Sweet Home 3D anchors the last line's baseline; OFP the block's centre
    const size = lb.size * 100, up = labelRaise(lb.text, size), a = (lb.rotation ?? 0) * Math.PI / 180
    const x = pos[0] * 100 - up * Math.sin(a), y = -pos[1] * 100 + up * Math.cos(a)
    labelEls.push(el('label', {
      id: idFor(lb.id), level: levelAttr(lb.attachment ? {} : lb), x: fmt(x), y: fmt(y), angle: lb.rotation ? rad(mod360(lb.rotation)) : undefined, color: argb(lb.style?.fill)
    }, [el('textStyle', { fontSize: fmt(size) }), el('text', {}, lb.text)]))
  }

  // ---- compass ----
  const compassEls = []
  const [first, ...more] = doc.compasses || []
  if (more.length) lose('compasses after the first', more.map(c => c.id).join(', '))
  if (first || doc.metadata?.northAngle !== undefined) {
    if (first?.level !== undefined) lose('compass level', first.id)
    compassEls.push(el('compass', {
      x: first ? X(first.position) : '-100.0', y: first ? Y(first.position) : '50.0', diameter: first ? cm(first.size) : '100.0',
      northDirection: rad(mod360(doc.metadata?.northAngle ?? 0)), visible: first ? 'true' : 'false'
    }))
    if (doc.metadata?.northAngle === undefined) notes.push('northAngle absent (north unknown): written as 0')
  }

  // ---- what has no place in Sweet Home 3D ----
  for (const list of ['views', 'images', 'scaleBars']) if (doc[list]?.length) lose(list, doc[list].map(e => e.id).join(', '))
  if (doc.openings?.length) lose('openings (not yet written)', doc.openings.map(e => e.id).join(', '))
  if (doc.stairs?.length) lose('stairs (not yet written)', doc.stairs.map(e => e.id).join(', '))
  if (doc.floorOpenings?.length) lose('floorOpenings (not yet written)', doc.floorOpenings.map(e => e.id).join(', '))
  const tagged = [], styled = []
  for (const list of ['walls', 'openings', 'rooms', 'areas', 'items', 'worktops', 'shapes', 'labels', 'dimensions', 'stairs']) {
    for (const e of doc[list] || []) {
      if (e.tags?.length) tagged.push(e.id)
      if (e.style && list !== 'shapes' && list !== 'labels') styled.push(e.id)
    }
  }
  if (tagged.length) lose('tags', tagged.join(', '))
  if (styled.length) lose('style', styled.join(', '))
  for (const k of ['description', 'client', 'project', 'revision', 'created', 'modified', 'location']) if (doc.metadata?.[k] !== undefined) lose(`metadata.${k}`, 'file')
  if (doc.displayUnits) lose('displayUnits', 'file')

  for (const [what, ids] of lost) notes.push(`not written: ${what}: ${ids.join(', ')}`)

  const firstLevel = levels.levels[0]
  const home = el('home', {
    version: FORMAT_VERSION, name: `${doc.metadata?.name ?? 'Untitled'}.sh3d`, wallHeight: cm(firstLevel?.height ?? 2.4)
  }, [
    ...(doc.metadata?.author ? [el('property', { name: 'Author', value: doc.metadata.author })] : []),
    ...compassEls, ...levelEls, ...pieceEls, ...wallEls, ...roomEls, ...polylineEls, ...dimensionEls, ...labelEls
  ])
  const xml = xmlDocument(home)
  return { xml, entries: [{ name: 'Home.xml', data: xml }, ...[...modelEntries].map(([name, data]) => ({ name, data }))], notes }
}
