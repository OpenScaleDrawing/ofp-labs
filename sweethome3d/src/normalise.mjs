// Reduces an OFP document to world geometry, so that two files that describe
// the same plan in different ways (a wall's reference line on a face or on
// its centre, an opening measured from either end, a staircase or a stair
// item) compare equal. Then compares two such reductions.
//
// What the reduction keeps is what the Sweet Home 3D writer carries; what it
// leaves out is the writer's list of losses (README, "What is lost"). The
// few losses that depend on a value rather than a property are the
// exclusions below.

import {
  levelIndex, wallById, joinedCentres, itemHeightUnderWorktops, elementLevel, wallHeight, openingCentre, openingHeight, openingSill, itemPlacement, itemHeight,
  flattenShape, stairFootprint, rectangle, labelPosition, dimensionEnds, xmlId, mod360, LINE_WIDTH, cabinetAround, faceColor
} from './ofp.mjs'
import { ringArea, worktopPieces } from './geometry.mjs'
import { fitSinks } from './sinks.mjs'
import { forOpening, flipsKind } from './catalogue.mjs'
import { roomOutline as findOutline } from './room-outline.mjs'

const SASH_OPS = new Set(['swing', 'sideHung'])
const KEPT_OPS = { window: ['fixed', 'sideHung', 'sliding', 'verticalSliding'], door: ['swing', 'sliding', 'verticalSliding'] }
const KEPT_DASH = new Set(['solid', 'dotted', 'dashed', 'dashDot', 'dashDotDot'])
export const WORKTOP_NAME = 'Worktop'

// Losses that depend on the source value: which properties of a source
// element are not compared.
export const EXCLUSIONS = [
  {
    kind: 'openings', props: ['operation', 'hingeEnd', 'swingSide', 'leaves', 'openAngle'], why: 'an operation Sweet Home 3D has no model for',
    when: src => src.kind !== 'doorway' && !(KEPT_OPS[src.kind === 'window' ? 'window' : 'door'].includes(src.operation ?? (src.kind === 'window' ? 'fixed' : 'swing')))
  },
  { kind: 'openings', props: ['kind'], why: 'a gate is written as a door', when: src => src.kind === 'gate' },
  {
    // the writer's report says so: a door above the floor drawn as a French or
    // slider window reads back as a window, a window at the floor drawn as
    // the slider window as a sliding door
    kind: 'openings', props: ['kind', 'operation', 'hingeEnd', 'swingSide', 'leaves', 'openAngle'], why: 'the piece the opening is drawn with reads back as the other of door and window',
    when: src => {
      const operation = src.operation ?? (src.kind === 'window' ? 'fixed' : 'swing')
      return flipsKind(src, forOpening(src.kind, operation, src.leaves, src.glazed === true), openingSill(src), SASH_OPS.has(operation))
    }
  },
  {
    kind: 'openings', props: ['operation', 'hingeEnd', 'swingSide', 'leaves', 'openAngle'], why: 'a solid sliding door is the catalogue\'s door, which nothing marks as sliding',
    when: src => src.kind !== 'window' && src.kind !== 'doorway' && src.operation === 'sliding' && src.glazed !== true
  },
  {
    kind: 'items', props: ['catalogId'], why: 'an item not read from Sweet Home 3D\'s default catalogue is written as that catalogue\'s piece for its type',
    when: src => !(src.vendor === 'sweethome3d' && src.catalogId && !src.extensions?.sweethome3d?.doorOrWindow && /^com\/eteks\/sweethome3d\/io\/resources\/.+\.obj$/.test(String(src.extensions?.sweethome3d?.model ?? '')))
  },
  { kind: 'items', props: ['centre', 'width'], why: 'an appliance standing in a cabinet is written a little narrower and a little forward', when: src => src.inCabinet !== undefined },
  { kind: 'items', props: ['color'], why: 'a rug with no color is given one, to show on a white floor', when: src => src.type === 'rug' && !src.finish?.color },
  { kind: 'items', props: ['color'], why: 'a wall-hung television with no color is shown as a dark box', when: src => src.type === 'tv' && !src.finish?.color },
  { kind: 'items', props: ['color'], why: 'a dishwasher with no color is shown in stainless steel gray', when: src => src.type === 'dishwasher' && !src.finish?.color },
  { kind: 'shapes', props: ['dash'], why: 'a dash pattern Sweet Home 3D does not name', when: src => !KEPT_DASH.has(src.style?.dash ?? 'solid') }
]

const canonRing = ring => {
  let r = ring.map(p => [p[0], p[1]])
  if (ringArea(r) < 0) r = r.reverse()
  let k = 0
  const key = p => [Math.round(p[0] * 1000), Math.round(p[1] * 1000)]
  for (let i = 1; i < r.length; i++) {
    const a = key(r[i]), b = key(r[k])
    if (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])) k = i
  }
  return [...r.slice(k), ...r.slice(0, k)]
}

export function normalise (given, { roomOutline = findOutline } = {}) {
  // as the writer writes it: sinks under worktops are units of their own
  const { doc, cuts, fitted } = fitSinks(given)
  const levels = levelIndex(doc)
  const lvl = id => (levels.levels.length ? levels.of(id).index : null)
  const walls = wallById(doc)
  const id = x => xmlId(x)
  const out = { metadata: {}, levels: {}, walls: {}, corners: {}, openings: {}, rooms: {}, areas: {}, items: {}, stairs: {}, floorOpenings: [], shapes: {}, labels: {}, dimensions: {}, compass: {} }
  const src = { openings: {}, shapes: {}, items: {}, floorOpenings: [], carriesCutOuts: (doc.items || []).some(i => i.extensions?.sweethome3d?.staircaseCutOutShape) }

  out.metadata.file = { name: doc.metadata?.name, author: doc.metadata?.author, northAngle: mod360(doc.metadata?.northAngle ?? 0) }
  for (const l of levels.levels) out.levels[l.index] = { name: l.name ?? l.id, elevation: l.elevation, height: l.height }

  const { centres } = joinedCentres(doc)
  for (const w of doc.walls || []) {
    const c = centres.get(w.id)
    out.walls[id(w.id)] = { level: lvl(w.level), start: c.start, end: c.end, thickness: c.thickness, height: wallHeight(w, levels), ...(w.construction === 'open' ? {} : { leftColor: faceColor(w, 'leftFinish'), rightColor: faceColor(w, 'rightFinish') }) }
    for (const j of w.connections || []) {
      if (!j.toEnd || !walls.has(j.to)) continue
      // an open wall is written as a railing piece, which joins nothing
      if (w.construction === 'open' || walls.get(j.to).construction === 'open') continue
      const pair = [`${id(w.id)}:${j.at}`, `${id(j.to)}:${j.toEnd}`].sort().join(' ')
      out.corners[pair] = { joined: true }
    }
  }

  for (const op of doc.openings || []) {
    const w = walls.get(op.wall)
    if (!w) continue
    const kind = op.kind === 'gate' ? 'door' : op.kind
    const o = {
      wall: id(op.wall), kind, centre: openingCentre(op, w), width: op.width, height: openingHeight(op, w, levels), sill: openingSill(op),
      shape: op.shape ?? 'rectangle', color: op.finish?.color
    }
    if (o.shape === 'arched') o.archRise = op.archRise ?? op.width / 2
    if (kind !== 'doorway') {
      o.operation = op.operation ?? (kind === 'window' ? 'fixed' : 'swing')
      if (SASH_OPS.has(o.operation)) {
        o.hingeEnd = op.hingeEnd ?? 'start'
        o.swingSide = op.swingSide ?? 'left'
        o.leaves = op.leaves ?? 1
        if (o.operation === 'swing') o.openAngle = op.openAngle ?? 90
      }
    }
    out.openings[id(op.id)] = o
    src.openings[id(op.id)] = op
  }

  for (const r of doc.rooms || []) {
    let ring = r.derived?.polygon?.outer
    if (!ring && roomOutline) ring = roomOutline(r, doc).ring
    if (!ring) continue // no outline: the writer cannot write the room either
    out.rooms[id(r.id)] = { level: lvl(r.level), name: r.name ?? 'Room', point: r.point, ring: canonRing(ring), area: Math.abs(ringArea(ring)), floorColor: r.floorFinish?.color }
  }
  for (const a of doc.areas || []) {
    out.areas[id(a.id)] = { level: lvl(a.level), ring: canonRing(a.polygon.outer), area: Math.abs(ringArea(a.polygon.outer)), floorColor: a.floorFinish?.color }
  }

  for (const it of doc.items || []) {
    const place = itemPlacement(it, walls)
    if (!place) continue
    const level = lvl(it.host ? walls.get(it.host.wall)?.level : it.level)
    if (it.extensions?.sweethome3d?.staircaseCutOutShape) {
      // a Sweet Home 3D stair read as an item: compared as a stair footprint
      out.stairs[id(it.id)] = { level, ring: canonRing(rectangle(place.position, it.width, it.depth, place.rotation)) }
      continue
    }
    // the source as compared, marked when it stands in a cabinet (EXCLUSIONS)
    const cabinet = cabinetAround(it, doc, walls)
    src.items[id(it.id)] = cabinet === undefined ? it : { ...it, inCabinet: cabinet }
    out.items[id(it.id)] = {
      level, centre: place.position, width: it.width, depth: it.depth, height: fitted.has(it.id) ? it.height : itemHeightUnderWorktops(it, doc, place).height, elevation: it.elevation ?? 0,
      rotation: place.rotation, mirror: !!it.mirror, color: it.finish?.color, name: it.name ?? it.type,
      catalogId: it.vendor === 'sweethome3d' ? it.catalogId : undefined
    }
  }
  for (const wt of doc.worktops || []) {
    const top = wt.elevation ?? 0.9, t = wt.thickness ?? 0.03
    worktopPieces(wt.polygon.outer, cuts.get(wt.id)).rects.forEach((r, k) => {
      const pid = k === 0 ? wt.id : `${wt.id}-${k + 1}`
      src.items[id(pid)] = wt
      out.items[id(pid)] = {
        level: lvl(wt.level), centre: r.centre, width: r.width, depth: r.depth, height: t, elevation: top - t,
        rotation: r.rotation, mirror: false, color: wt.finish?.color, name: wt.name ?? WORKTOP_NAME, catalogId: undefined
      }
    })
  }
  for (const st of doc.stairs || []) {
    const fp = stairFootprint(st)
    if (!fp) continue
    const from = typeof st.from === 'string' ? st.from : undefined
    out.stairs[id(st.id)] = { level: lvl(from), ring: canonRing(fp.ring) }
  }
  for (const f of doc.floorOpenings || []) {
    const ring = canonRing(f.polygon.outer)
    out.floorOpenings.push({ level: lvl(f.level), ring })
    src.floorOpenings.push(f)
  }

  for (const s of doc.shapes || []) {
    const flat = flattenShape(s)
    if (!flat) continue
    out.shapes[id(s.id)] = { level: lvl(s.level), points: flat.points, closed: flat.closed, stroke: s.style?.stroke, width: s.style?.width ?? LINE_WIDTH, dash: s.style?.dash ?? 'solid' }
    src.shapes[id(s.id)] = s
  }
  for (const lb of doc.labels || []) {
    const position = labelPosition(given, lb)
    if (!position) continue
    out.labels[id(lb.id)] = { level: lvl(lb.attachment ? elementLevel(given, lb.attachment.element) : lb.level), text: lb.text, size: lb.size, position, rotation: mod360(lb.rotation ?? 0), fill: lb.style?.fill }
  }
  for (const d of doc.dimensions || []) {
    const ends = dimensionEnds(doc, d)
    if (!ends) continue
    out.dimensions[id(d.id)] = { level: lvl(d.of ? walls.get(d.of.element)?.level : d.level), from: ends.from, to: ends.to, offset: d.offset ?? 0 }
  }
  const c = doc.compasses?.[0]
  if (c) out.compass.first = { position: c.position, size: c.size }

  return { out, src }
}

// ---- comparison ----

const ANGLES = new Set(['rotation', 'openAngle', 'northAngle'])
const TOL = { length: 0.001, angle: 0.01, area: 0.01 }

function differs (prop, a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (ANGLES.has(prop)) {
      const d = Math.abs(mod360(a) - mod360(b))
      return Math.min(d, 360 - d) > TOL.angle
    }
    if (prop === 'area') return Math.abs(a - b) > TOL.area * Math.max(Math.abs(a), Math.abs(b))
    return Math.abs(a - b) > TOL.length
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length !== b.length || a.some((x, i) => differs(prop, x, b[i]))
  return a !== b
}

const show = v => JSON.stringify(v, (k, x) => (typeof x === 'number' ? Math.round(x * 10000) / 10000 : x))

// Returns a list of differences between two reductions; empty means equal.
// The exclusions apply to properties of `a`, the source.
export function compare (na, nb) {
  const diffs = []
  const a = na.out, b = nb.out
  const skip = (kind, key) => {
    const s = na.src[kind]?.[key]
    if (!s) return new Set()
    return new Set(EXCLUSIONS.filter(e => e.kind === kind && e.when(s)).flatMap(e => e.props))
  }
  for (const kind of Object.keys(a)) {
    if (kind === 'floorOpenings') continue
    const keys = new Set([...Object.keys(a[kind]), ...Object.keys(b[kind])])
    for (const key of [...keys].sort()) {
      const x = a[kind][key], y = b[kind][key]
      if (!x) { diffs.push(`${kind} ${key}: only in the second`); continue }
      if (!y) { diffs.push(`${kind} ${key}: only in the first`); continue }
      const excluded = skip(kind, key)
      for (const prop of new Set([...Object.keys(x), ...Object.keys(y)])) {
        if (excluded.has(prop)) continue
        if (differs(prop, x[prop], y[prop])) diffs.push(`${kind} ${key}.${prop}: ${show(x[prop])} != ${show(y[prop])}`)
      }
    }
  }
  // floor openings have no stable id: match them by level and outline
  // a floor opening with no stair is not written, unless a stair item read
  // from Sweet Home 3D carries its cut-out in its extension
  const fa = a.floorOpenings.filter((_, i) => na.src.floorOpenings[i].stair || na.src.carriesCutOuts)
  const fb = [...b.floorOpenings]
  for (const f of fa) {
    const i = fb.findIndex(g => g.level === f.level && !differs('ring', f.ring, g.ring))
    if (i < 0) diffs.push(`floorOpenings: ${show(f)} has no match in the second`)
    else fb.splice(i, 1)
  }
  for (const g of fb) diffs.push(`floorOpenings: ${show(g)} only in the second`)
  return diffs
}

