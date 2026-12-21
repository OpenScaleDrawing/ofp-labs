// OFP file → OpenCalque drawing, and what could not be carried over.
//
// `toOpenCalque` builds ordered lists of layers, materials and nodes;
// `assemble` gives them order keys and makes the document. The lists are what a
// converter inside OpenCalque would turn into operations instead.
//
// Always format 18: OpenCalque's published schema accepts no other.

import { generateNKeysBetween } from '../vendor/fractional-indexing/index.js'
import { ITEM_KINDS, KINDS, MANY_TO_ONE, MATERIAL_PATTERNS, SLIDING_DOORS, doorTypeOf, windowTypeOf } from './tables.mjs'
import { FORMAT_VERSION, middleAcross, sizeOf } from './adapter.mjs'
import { entryOf } from './entries.mjs'
import { add, angle, cross, directionOf, length, mToMm, ofpAngleOf, place, rightOf, rotate, roundTo, scale, sub, textCentreOffset, toOcPoint, unit } from './frame.mjs'

export class Refused extends Error {}

const isPlain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const mm = mToMm
const LIST_LAYERS = { walls: 'Walls', separators: 'Walls', openings: 'Walls', stairs: 'Walls', floorOpenings: 'Walls', rooms: 'Rooms', areas: 'Rooms', items: 'Furniture', worktops: 'Furniture', drawing: 'Notes' }
const DASHES = { dashed: [8, 4], dotted: [1, 3], dashDot: [8, 3, 1, 3] }
const KNOWN_METADATA = ['name', 'author', 'client', 'project', 'northAngle', 'generator']

export function toOpenCalque(ofp) {
  if (!isPlain(ofp) || typeof ofp.openfloorplan !== 'string') throw new Refused('this is not an OFP file (it has no "openfloorplan" version)')
  return new Writer(ofp).run()
}

class Writer {
  constructor(ofp) {
    this.ofp = ofp
    this.losses = []
    this.entries = []
    this.nodes = []
    this.layers = new Map()
    this.materials = new Map()
    this.walls = new Map()
    // Node ids: OFP's own ids are kept; ids made here avoid all of them.
    this.used = new Set()
    this.reserved = new Set()
    for (const value of Object.values(ofp)) if (Array.isArray(value)) for (const el of value) if (typeof el?.id === 'string') this.reserved.add(el.id)
  }

  // A line of the losses, and the same as report entries (src/entries.mjs):
  // kind 'lost' (a whole element, or the file's own data, left out) or
  // 'changed' (an element written, but differently: what it loses is one of
  // its properties); id an element's id, or null for the file.
  // `elements` gives a file-level line one entry per element it names; `key`
  // names a kind of line a page must recognise.
  entry(kind, id, what, { elements, key } = {}) {
    this.losses.push(id ? `${id}: ${what}` : what)
    if (elements) for (const e of elements) this.entries.push(entryOf(kind, e, what, what, key))
    else this.entries.push(entryOf(kind, id || null, what, undefined, key))
  }

  fresh(base) {
    let id = base
    for (let i = 2; this.used.has(id) || this.reserved.has(id); i++) id = `${base}_${i}`
    this.used.add(id)
    return id
  }

  own(id) {
    if (typeof id !== 'string' || !id || this.used.has(id)) return this.fresh(typeof id === 'string' && id ? id : 'node')
    this.used.add(id)
    return id
  }

  add(node) {
    this.nodes.push(node)
    return node
  }

  layerFor(el, list) {
    const tag = el.tags?.find((t) => typeof t === 'string' && t.startsWith('layer:'))
    const name = tag ? tag.slice('layer:'.length) : LIST_LAYERS[list]
    if (!this.layers.has(name)) this.layers.set(name, { id: `layer_${this.layers.size + 1}`, name })
    return this.layers.get(name).id
  }

  // A finish as a material of the drawing, one per distinct name and colour.
  materialFor(finish) {
    if (!isPlain(finish) || (!finish.material && !finish.color)) return undefined
    const key = `${finish.material ?? ''}|${finish.color ?? ''}`
    if (!this.materials.has(key)) {
      const name = [finish.material ? finish.material[0].toUpperCase() + finish.material.slice(1) : 'Colour', finish.color].filter(Boolean).join(' ')
      const pattern = MATERIAL_PATTERNS[finish.material]
      this.materials.set(key, { id: `material_${this.materials.size + 1}`, name, ...(finish.color ? { fill: finish.color } : {}), ...(pattern ? { pattern: { kind: pattern } } : {}) })
    }
    return this.materials.get(key).id
  }

  style(el, { text = false } = {}) {
    const s = {}
    if (text) {
      if (el.style?.fill) s.stroke = el.style.fill
    } else {
      if (el.style?.stroke) s.stroke = el.style.stroke
      if (el.style?.fill) s.fill = el.style.fill
      if (DASHES[el.style?.dash]) s.dash = DASHES[el.style.dash]
    }
    return Object.keys(s).length ? { style: s } : {}
  }

  base(el, list, parent, type) {
    const node = { id: this.own(el.id), type, parent, layer: this.layerFor(el, list) }
    if (typeof el.name === 'string' && el.name) node.name = el.name
    const free = (el.tags ?? []).filter((t) => typeof t === 'string' && !t.startsWith('layer:'))
    if (free.length) this.entry('changed', el.id, `tags ${free.map((t) => JSON.stringify(t)).join(', ')}: OpenCalque has no tags${free.some((t) => t.startsWith('status:')) ? ', so the renovation status is lost' : ''}`)
    const foreign = Object.keys(el.extensions ?? {}).filter((k) => k !== 'opencalque')
    if (foreign.length) this.entry('changed', el.id, `extension data of ${foreign.join(', ')}: not converted`, { key: 'other-extensions' })
    if (el.confidence !== undefined) this.entry('changed', el.id, 'measurement confidence: not converted')
    return node
  }

  run() {
    const { ofp } = this
    const meta = isPlain(ofp.metadata) ? ofp.metadata : {}
    const name = typeof meta.name === 'string' && meta.name ? meta.name : 'Untitled'
    const info = {}
    for (const key of ['author', 'client', 'project']) if (typeof meta[key] === 'string') info[key] = meta[key]
    const other = Object.keys(meta).filter((k) => !KNOWN_METADATA.includes(k))
    if (other.length) this.entry('lost', null, `metadata ${other.join(', ')}: OpenCalque keeps only a name, author, client and project`)
    const ids = (list) => list.map((e, i) => (typeof e?.id === 'string' ? e.id : `${i}`))
    if (ofp.views?.length) this.entry('lost', null, `views (${ofp.views.map((v) => v.name ?? v.id).join(', ')}): OpenCalque has no views of this kind`, { elements: ids(ofp.views) })
    if (ofp.images?.length) this.entry('lost', null, `${ofp.images.length} image(s): not converted`, { elements: ids(ofp.images) })

    this.page = this.add({ id: this.fresh('page_1'), type: 'page', parent: null, name })
    if (typeof meta.northAngle === 'number' && meta.northAngle !== 0) this.page.north = meta.northAngle
    this.levels()

    for (const w of ofp.walls ?? []) this.wall(w)
    for (const s of ofp.separators ?? []) this.add({ ...this.base(s, 'separators', this.parentOf(s), 'divider'), a: toOcPoint(s.start), b: toOcPoint(s.end) })
    for (const r of ofp.rooms ?? []) this.room(r)
    for (const a of ofp.areas ?? []) this.area(a)
    for (const o of ofp.openings ?? []) this.opening(o)
    for (const s of ofp.stairs ?? []) this.stair(s)
    for (const f of ofp.floorOpenings ?? []) this.outlined(f, 'floorOpenings')
    for (const w of ofp.worktops ?? []) this.outlined(w, 'worktops')
    for (const i of ofp.items ?? []) this.item(i)
    for (const s of ofp.shapes ?? []) this.shape(s)
    for (const d of ofp.dimensions ?? []) this.dimension(d)
    for (const l of ofp.labels ?? []) this.label(l)
    for (const c of ofp.compasses ?? []) this.compass(c)
    for (const b of ofp.scaleBars ?? []) this.scaleBar(b)
    for (const node of ofp.extensions?.opencalque?.unhosted ?? []) this.unhosted(node)

    // OpenCalque needs a layer even in a drawing with nothing on it.
    if (this.layers.size === 0) this.layerFor({}, 'walls')
    // complete: every loss of OFP → OpenCalque is listed.
    return { name, info, layers: [...this.layers.values()], materials: [...this.materials.values()], nodes: this.nodes, losses: this.losses, entries: this.entries, complete: true, warnings: [] }
  }

  // OFP levels become level nodes on the one page, in elevation order, and the
  // page then holds only its levels. With no levels, everything is on the page.
  levels() {
    const levels = (this.ofp.levels ?? []).filter((l) => typeof l?.id === 'string')
    this.levelIds = new Map()
    if (levels.length === 0) {
      this.page.wallHeight = 2400
      return
    }
    const sorted = levels.map((l, i) => ({ l, i, e: l.elevation ?? 0 })).sort((a, b) => a.e - b.e || a.i - b.i)
    let previous
    for (const { l, e } of sorted) {
      const height = l.height ?? 2.4
      const node = this.add({ id: this.own(l.id), type: 'level', parent: this.page.id, height: mm(height) })
      if (typeof l.name === 'string') node.name = l.name
      if (previous) {
        const gap = e - (previous.e + previous.height)
        if (gap > 0) node.slab = mm(gap)
        else if (gap < 0) this.entry('changed', l.id, 'a level that starts below the top of the one under it: stacked on it')
      }
      if (l.offset && (l.offset[0] !== 0 || l.offset[1] !== 0)) this.entry('changed', l.id, `level offset [${l.offset.join(', ')}]: OpenCalque draws every level in place, one over the other`)
      if (l.footprint) this.entry('changed', l.id, 'level footprint: not converted')
      if (l.cutHeight !== undefined) this.entry('changed', l.id, 'level cut height: not converted')
      this.levelIds.set(l.id, node.id)
      previous = { e, height }
    }
    if (sorted[0].e !== 0) this.entry('changed', sorted[0].l.id, `the lowest level is at ${sorted[0].e} m: OpenCalque stacks levels from 0`)
    this.firstLevel = this.levelIds.get(sorted[0].l.id)
  }

  parentOf(el) {
    if (this.levelIds.size === 0) return this.page.id
    return this.levelIds.get(el.level) ?? this.firstLevel
  }

  wall(w) {
    const parent = this.parentOf(w)
    let a = toOcPoint(w.start)
    let b = toOcPoint(w.end)
    const [left, right] = [mm(w.leftWidth ?? 0), mm(w.rightWidth ?? 0)]
    const node = this.base(w, 'walls', parent, 'wall')
    if (left === right) node.thickness = left + right
    else if (left === 0) Object.assign(node, { thickness: right, justify: 'left' })
    else if (right === 0) Object.assign(node, { thickness: left, justify: 'right' })
    else {
      // No OpenCalque wall has unequal widths either side of its line: the line
      // moves to the middle, so the faces stay where they were.
      const shift = scale(rightOf(unit(sub(b, a))), (right - left) / 2)
      a = roundPoint(add(a, shift))
      b = roundPoint(add(b, shift))
      node.thickness = left + right
      this.entry('changed', w.id, 'a wall whose widths differ either side of its line: its line moved to its middle')
    }
    if (!(node.thickness > 0)) {
      node.thickness = 1
      this.entry('changed', w.id, 'a wall of no thickness: drawn 1 mm thick')
    }
    Object.assign(node, { a, b })
    if (typeof w.height === 'number') node.height = mm(w.height)
    const material = this.materialFor(w.material)
    if (material) node.material = material
    if (w.construction === 'open') this.entry('changed', w.id, 'an open wall (a railing or balustrade): drawn as a solid wall')
    if (w.leftFinish || w.rightFinish) this.entry('changed', w.id, 'finishes on the faces of a wall: OpenCalque gives a wall one material')
    this.add(node)
    this.walls.set(w.id, { node, ofp: w })
  }

  room(r) {
    const node = { ...this.base(r, 'rooms', this.parentOf(r), 'room'), ...toOcPoint(r.point) }
    const material = this.materialFor(r.floorFinish)
    if (material) node.material = material
    if (r.use) this.entry('changed', r.id, `room use "${r.use}": OpenCalque rooms have a name only`)
    this.add(node)
  }

  area(a) {
    const outer = a.polygon?.outer ?? []
    const node = { ...this.base(a, 'areas', this.parentOf(a), 'polyline'), points: outer.map(toOcPoint), closed: true }
    if (a.floorFinish?.color) node.style = { fill: a.floorFinish.color }
    this.add(node)
    this.entry('changed', a.id, 'an area: drawn as an outline, its name as a text')
    if (a.name) this.textAt(a, 'areas', this.parentOf(a), a.name, 250, centreOf(outer), 0)
  }

  opening(o) {
    const host = this.walls.get(o.wall)
    if (!host) return this.entry('lost', o.id, `in "${o.wall}", which is not a converted wall: left out`)
    const wall = host.node
    const d = unit(sub(wall.b, wall.a))
    const wallLength = length(sub(wall.b, wall.a))
    const along = o.anchor === 'end' ? wallLength - mm(o.position) : mm(o.position)
    const width = mm(o.width)
    // Centred in the wall's thickness, whichever line it is drawn by, as
    // OpenCalque places an opening.
    const centre = add(add(wall.a, scale(d, along)), scale(rightOf(d), middleAcross(wall)))
    const dir = directionOf(wall.a, wall.b)
    const side = o.kind === 'doorway' ? 'right' : o.swingSide ?? 'left'
    const rotation = side === 'right' ? dir : angle(dir + 180)
    const zeroAtStart = side === 'right'
    const atZero = (end) => (end === 'start') === zeroAtStart
    const props = { width }
    let kind = 'arch.door'

    const lost = ['inset', 'insetFace', 'shape', 'archRise', 'leafConstruction', 'finish', 'revealFinish'].filter((k) => o[k] !== undefined)
    if (o.kind === 'window') {
      kind = 'arch.window'
      const { type, nearest } = windowTypeOf(o.operation)
      if (nearest) this.entry('changed', o.id, `window operation "${o.operation}": OpenCalque has no such window, drawn as a fixed one (shut)`)
      props.type = type
      props.panes = Math.max(1, Math.round(o.leaves ?? 1))
      if (type === 'Casement' || type === 'Tilt and turn') {
        props.angle = roundTo(Math.min(1, Math.max(0, o.openFraction ?? 1)) * 90, 0.001)
        // The jamb an odd pane is hinged on: OFP's hingeEnd, as for a door.
        props.hinge = atZero(o.hingeEnd ?? 'start') ? 'Left' : 'Right'
      }
      if (type === 'Sliding') props.opened = roundTo(Math.min(1, Math.max(0, o.openFraction ?? 1)) * 100, 0.001)
      props.height = mm(o.height ?? 1.2)
      props.sillHeight = mm(o.sillHeight ?? 0.9)
    } else if (o.kind === 'doorway') {
      const sill = mm(o.sillHeight ?? 0)
      if (sill > 0) {
        kind = 'arch.wallopening'
        Object.assign(props, { height: mm(o.height ?? 2), sillHeight: sill })
      } else Object.assign(props, { type: 'Opening only', height: mm(o.height ?? 2) })
    } else {
      if (o.kind === 'gate') this.entry('changed', o.id, 'a gate: drawn as a door')
      const { type, nearest } = doorTypeOf(o.operation, o.leaves ?? 1)
      if (nearest) this.entry('changed', o.id, `door operation "${o.operation}": drawn as a ${type.toLowerCase()} swing door`)
      props.type = type
      props.height = mm(o.height ?? 2)
      if (o.sillHeight) props.sillHeight = mm(o.sillHeight)
      const hinged = atZero(o.hingeEnd ?? 'start') ? 'Left' : 'Right'
      if (type === 'Single') props.hinge = hinged
      if (SLIDING_DOORS.has(type)) props.slide = hinged
      if (type === 'Single' || type === 'Double') props.angle = o.openAngle ?? 90
      if (type === 'Sliding') {
        props.leaves = Math.min(4, Math.max(2, Math.round(o.leaves ?? 2)))
        props.opened = roundTo(Math.min(1, Math.max(0, o.openFraction ?? 1)) * 100, 0.001)
      }
      if (o.glazed && type !== 'Sliding') lost.push('glazed')
    }
    if (lost.length) this.entry('changed', o.id, `${lost.join(', ')}: not converted`)
    // What only OpenCalque knew (glazing, a double door's split…), kept on the way out.
    const kept = o.extensions?.opencalque?.kind === kind ? o.extensions.opencalque.props ?? {} : {}
    const node = { ...this.base(o, 'openings', wall.parent, 'parametric'), kind, props: { ...validProps(kind, kept, OPENING_DERIVED), ...props } }
    if (!o.tags?.some((t) => t.startsWith?.('layer:'))) node.layer = wall.layer
    const at = sub(centre, place({ x: width / 2, y: 0 }, { x: 0, y: 0, rotation }))
    Object.assign(node, roundPoint(at), rotation ? { rotation } : {})
    this.add(node)
  }

  stair(s) {
    const parent = typeof s.from === 'string' ? this.levelIds.get(s.from) ?? this.parentOf({}) : this.parentOf({})
    if (isPlain(s.from)) this.entry('changed', s.id, 'a staircase starting on a landing of another: placed on the first level')
    const w = mm(s.width)
    const segments = s.segments ?? []
    const flights = segments.filter((g) => g.type === 'flight')
    const turns = segments.filter((g) => g.type !== 'flight')
    const fromLevel = this.ofp.levels?.find((l) => l.id === s.from) ?? this.ofp.levels?.[0]
    const toLevel = this.ofp.levels?.find((l) => l.id === s.to)
    const rise = toLevel ? (toLevel.elevation ?? 0) - (fromLevel?.elevation ?? 0) - (s.baseHeight ?? 0) : s.rise
    const height = typeof rise === 'number' && rise > 0 ? mm(rise) : 2700
    if (!(typeof rise === 'number' && rise > 0)) this.entry('changed', s.id, 'a staircase whose rise is unknown: 2.7 m')
    if (s.baseHeight) this.entry('changed', s.id, 'a staircase raised off its floor (baseHeight): drawn from the floor')
    if (s.finish || s.treadFinish) this.entry('changed', s.id, 'stair finishes: not converted')

    const treads = (f) => Math.max(1, f.risers - 1)
    const tread = (f) => roundTo(mm(f.length) / treads(f), 0.1)
    const sameWidth = (g) => g.width === undefined || mm(g.width) === w
    const quarter = (g) => g.type === 'landing' && (g.turn === 'left' || g.turn === 'right') && (g.angle ?? 90) === 90
    const turnOf = (g) => (g.turn === 'left' ? 'Left' : 'Right')
    let kind
    let props
    if (segments.length === 1 && flights.length === 1) {
      kind = 'arch.stair'
      props = { width: w, steps: treads(flights[0]), tread: tread(flights[0]) }
    } else if (segments.length === 3 && segments[0].type === 'flight' && quarter(segments[1]) && segments[2].type === 'flight' && segments.every(sameWidth)) {
      kind = 'arch.stair.l'
      props = { width: w, steps: treads(segments[0]) + treads(segments[2]), before: treads(segments[0]), tread: tread(segments[0]), turn: turnOf(segments[1]) }
      if (tread(segments[2]) !== props.tread) this.entry('changed', s.id, 'flights of different tread depths: drawn with the first flight\'s')
    } else if (segments.length === 4 && segments[0].type === 'flight' && quarter(segments[1]) && quarter(segments[2]) && segments[1].turn === segments[2].turn && segments[3].type === 'flight' && sameWidth(segments[0]) && sameWidth(segments[1]) && sameWidth(segments[3]) && treads(segments[0]) === Math.round((treads(segments[0]) + treads(segments[3])) / 2)) {
      kind = 'arch.stair.u'
      const gap = segments[2].width === undefined ? 0 : Math.max(0, mm(segments[2].width) - w)
      props = { width: w, steps: treads(segments[0]) + treads(segments[3]), tread: tread(segments[0]), gap, turn: turnOf(segments[1]) }
      if (tread(segments[3]) !== props.tread) this.entry('changed', s.id, 'flights of different tread depths: drawn with the first flight\'s')
    }
    const base = this.base(s, 'stairs', parent, 'parametric')
    if (kind) {
      props.height = height
      const node = { ...base, kind, props: { ...validProps(kind, s.extensions?.opencalque?.kind === kind ? s.extensions.opencalque.props ?? {} : {}, STAIR_DERIVED), ...props } }
      this.placeStair(node, toOcPoint(s.start), s.direction ?? 0, w)
      return this.add(node)
    }
    // Any other staircase: each flight a straight stair of its own, where the
    // segments before it put it.
    this.entry('changed', s.id, `a staircase of ${segments.map((g) => g.type).join(', ')}: drawn as ${flights.length} straight flight(s)${turns.some((g) => g.type === 'winder') ? ', its winders left out' : ''}`)
    const totalRisers = flights.reduce((n, f) => n + f.risers, 0) + segments.filter((g) => g.type === 'winder').reduce((n, g) => n + (g.risers ?? 0), 0)
    let at = [...s.start]
    let dir = s.direction ?? 0
    let width = s.width
    segments.forEach((g, i) => {
      const gw = g.width ?? s.width
      if (g.type === 'flight') {
        const node = { ...(i === 0 ? base : { ...base, id: this.fresh(`${s.id}-${i}`) }), kind: 'arch.stair', props: { width: mm(gw), steps: treads(g), tread: tread(g), height: roundTo((height * g.risers) / totalRisers, 0.1) } }
        this.placeStair(node, toOcPoint(at), dir, mm(gw))
        this.add(node)
        at = addOfp(at, ofpScale(ofpDir(dir), g.length))
      } else if (g.type === 'landing' && (g.turn ?? 'none') === 'none') {
        at = addOfp(at, ofpScale(ofpDir(dir), g.length ?? 0))
      } else {
        // A turn: from the inner corner of its entry edge, its exit edge runs
        // out across the new direction (spec section 17.1).
        const sign = g.turn === 'left' ? -1 : 1
        const inner = addOfp(at, ofpScale(ofpDir(dir + 90 * sign), width / 2))
        dir = angle(dir + sign * (g.angle ?? 90))
        at = addOfp(inner, ofpScale(ofpDir(dir - 90 * sign), gw / 2))
      }
      width = gw
    })
  }

  // A stair's insertion point is the corner at its foot, where its first flight
  // starts on its left; OFP gives the middle of that edge.
  placeStair(node, start, direction, width) {
    const rotation = angle(direction)
    Object.assign(node, roundPoint(sub(start, rotate({ x: width / 2, y: 0 }, rotation))), rotation ? { rotation } : {})
  }

  // A worktop or a floor opening: a rectangle becomes OpenCalque's object, any
  // other outline a closed line.
  outlined(el, list) {
    const parent = this.parentOf(el)
    const outer = el.polygon?.outer ?? []
    const rect = rectangleOf(outer)
    if (el.polygon?.holes?.length) this.entry('changed', el.id, 'holes in an outline: not converted')
    if (!rect) {
      this.add({ ...this.base(el, list, parent, 'polyline'), points: outer.map(toOcPoint), closed: true })
      return this.entry('changed', el.id, `a ${list === 'worktops' ? 'worktop' : 'floor opening'} that is not a rectangle: drawn as its outline`)
    }
    const node = this.base(el, list, parent, 'parametric')
    if (list === 'worktops') {
      Object.assign(node, { kind: 'arch.worktop', props: { width: rect.w, depth: rect.d, thickness: mm(el.thickness ?? 0.03), height: mm(el.elevation ?? 0.9) } }, rect.at, rect.rotation ? { rotation: rect.rotation } : {})
      if (el.finish) this.entry('changed', el.id, 'worktop finish: not converted')
    } else {
      const centre = place({ x: rect.w / 2, y: rect.d / 2 }, { ...rect.at, rotation: rect.rotation })
      Object.assign(node, { kind: 'arch.slabopening', props: { type: 'Floor opening', width: rect.w, length: rect.d } }, roundPoint(centre), rect.rotation ? { rotation: rect.rotation } : {})
    }
    this.add(node)
  }

  item(i) {
    let position = i.position
    let rotation = i.rotation ?? 0
    let parent = this.parentOf(i)
    if (i.host) {
      const host = this.walls.get(i.host.wall)
      const placed = host && hostedPlace(host.ofp, i)
      if (!placed) return this.entry('lost', i.id, `hosted on "${i.host.wall}", which is not a converted wall: left out`)
      ;[position, rotation] = placed
      parent = host.node.parent
    }
    if (!Array.isArray(position)) return this.entry('lost', i.id, 'an item with no position: left out')
    const spec = i.vendor === 'opencalque' && KINDS[i.catalogId]?.role === 'item'
      ? { kind: i.catalogId, props: validProps(i.catalogId, i.extensions?.opencalque?.props ?? {}, new Set()) }
      : ITEM_KINDS[i.type]
    const centre = toOcPoint(position)
    const [w, d] = [mm(i.width), mm(i.depth)]
    if (!spec) return this.box(i, parent, centre, w, d, rotation)
    const props = { ...(spec.props ?? {}) }
    const row = KINDS[spec.kind]
    const [shape, a, b] = row.box
    if (shape === 'corner' || shape === 'centre') Object.assign(props, { [a]: w, [b]: d })
    else if (shape === 'diameter') props[a] = Math.max(w, d)
    else if (shape === 'cornerSofa') Object.assign(props, { length: w, returnLength: d })
    if (row.height && typeof i.height === 'number') props[row.height] = mm(i.height)
    // OFP gives a table no seat count, and OpenCalque's default, 6, draws three
    // 450 mm chairs to a side whatever the table's length. Its own example tables
    // seat about one to each 600 mm of a long side (1200 mm: 4, 1800: 6, 2200: 8);
    // a table is given as many, no more than fit without chairs overlapping.
    if (spec.kind === 'furn.table' && props.seats === undefined) props.seats = tableSeats(props.length)
    const size = sizeOf(spec.kind, props)
    const t = { x: 0, y: 0, rotation: angle(rotation), flipX: !!i.mirror }
    const node = { ...this.base(i, 'items', parent, 'parametric'), kind: spec.kind, props, ...roundPoint(sub(centre, place(size.centre, t))) }
    if (t.rotation) node.rotation = t.rotation
    if (i.mirror) node.flipX = true
    if (typeof i.elevation === 'number' && i.elevation !== 0) node.z = mm(i.elevation)
    if (MANY_TO_ONE.has(i.type)) this.entry('changed', i.id, `a ${i.type}: written as ${spec.kind} with ${JSON.stringify(spec.props)}, which comes back as a ${KINDS[spec.kind].type}`)
    if (shape === 'at' && (Math.abs(size.w - w) > 1 || Math.abs(size.d - d) > 1)) this.entry('changed', i.id, `a ${i.type} drawn at ${spec.kind}'s own size, not ${i.width} × ${i.depth} m`)
    if (i.finish) this.entry('changed', i.id, 'item finish: not converted')
    this.add(node)
  }

  // An item of a type no kind draws: a rectangle its size, and its name.
  box(i, parent, centre, w, d, rotation) {
    const r = angle(rotation)
    const corner = sub(centre, rotate({ x: w / 2, y: d / 2 }, r))
    const node = { ...this.base(i, 'items', parent, 'rect'), ...roundPoint(corner), width: w, height: d, ...(r ? { rotation: r } : {}) }
    this.add(node)
    this.textAt(i, 'items', parent, i.name ?? i.type, Math.min(200, Math.max(60, d / 4)), centre, r)
    this.entry('changed', i.id, `a ${i.type}: OpenCalque has no kind for it, drawn as a rectangle and its name`)
  }

  textAt(el, list, parent, text, size, centre, rotation) {
    const at = sub(centre, rotate(textCentreOffset(text, size), rotation))
    const node = { id: this.fresh(`${el.id}-text`), type: 'text', parent, layer: this.layerFor(el, list), ...roundPoint(at), text, size: roundTo(size, 0.1) }
    if (rotation) node.rotation = rotation
    this.add(node)
  }

  shape(s) {
    // a shape left out is only lost, with nothing said about its properties
    if (!['polygon', 'polyline', 'ellipse', 'curve'].includes(s.kind)) return this.entry('lost', s.id, `a shape of kind "${s.kind}": not converted`)
    const parent = this.parentOf(s)
    const node = { ...this.base(s, 'drawing', parent, 'polyline'), ...this.style(s) }
    if (s.kind === 'polygon') {
      Object.assign(node, { points: (s.outer ?? []).map(toOcPoint), closed: true })
      if (s.holes?.length) this.entry('changed', s.id, 'holes in a polygon: not converted')
    } else if (s.kind === 'polyline') node.points = s.points.map(toOcPoint)
    else if (s.kind === 'ellipse') {
      delete node.points
      Object.assign(node, { type: 'ellipse', cx: mm(s.center[0]), cy: mm(-s.center[1]), rx: mm(s.radiusX), ry: mm(s.radiusY) })
      if (s.rotation) node.rotation = angle(s.rotation)
      if (typeof s.startAngle === 'number' && typeof s.sweep === 'number' && s.sweep !== 0) {
        // OFP counts arcs from 12 o'clock, OpenCalque from the x axis; both clockwise.
        const from = s.startAngle - 90 + Math.min(0, s.sweep)
        node.from = roundTo(from, 0.001)
        node.to = roundTo(from + Math.abs(s.sweep), 0.001)
      }
    } else if (s.kind === 'curve') {
      Object.assign(node, { points: flattenCurve(s.points ?? [], !!s.closed).map(toOcPoint), ...(s.closed ? { closed: true } : {}) })
      this.entry('changed', s.id, 'a curve: drawn as straight segments')
    }
    this.add(node)
  }

  dimension(dim) {
    let from = dim.from
    let to = dim.to
    if (dim.of) {
      const wall = this.walls.get(dim.of.element)?.ofp ?? (this.ofp.separators ?? []).find((s) => s.id === dim.of.element)
      from = dim.derived?.from ?? wall?.start
      to = dim.derived?.to ?? wall?.end
    }
    if (!Array.isArray(from) || !Array.isArray(to)) return this.entry('lost', dim.id, 'a dimension whose ends cannot be found: left out')
    if (dim.of && (dim.of.edge ?? 'reference') !== 'reference' && !dim.derived) this.entry('changed', dim.id, 'a dimension of a wall face: measured along the wall\'s line')
    const parent = dim.of ? this.walls.get(dim.of.element)?.node.parent ?? this.parentOf(dim) : this.parentOf(dim)
    // OFP's offset is positive to the left of from→to, OpenCalque's to the right.
    this.add({ ...this.base(dim, 'drawing', parent, 'dimension'), ...this.style(dim), a: toOcPoint(from), b: toOcPoint(to), offset: mm(-(dim.offset ?? 0)) })
  }

  label(l) {
    let position = l.position
    if (!position && l.attachment) position = l.derived?.position ?? this.attachedPosition(l.attachment)
    if (!Array.isArray(position)) return this.entry('lost', l.id, 'a label whose position cannot be found: left out')
    if (l.attachment) this.entry('changed', l.id, 'a label attached to an element: placed where it is, not attached')
    const size = mm(l.size)
    const rotation = angle(l.rotation ?? 0)
    const at = sub(toOcPoint(position), rotate(textCentreOffset(l.text, size), rotation))
    const parent = l.attachment ? this.parentOf(this.elementById(l.attachment.element) ?? {}) : this.parentOf(l)
    const node = { ...this.base(l, 'drawing', parent, 'text'), ...this.style(l, { text: true }), ...roundPoint(at), text: l.text, size }
    if (rotation) node.rotation = rotation
    this.add(node)
  }

  elementById(id) {
    for (const value of Object.values(this.ofp)) if (Array.isArray(value)) for (const el of value) if (el?.id === id) return el
    return undefined
  }

  // The centre of an element a label is attached to, plus the label's offset
  // (spec section 8.1), for the elements whose centre is stored.
  attachedPosition(attachment) {
    const el = this.elementById(attachment.element)
    const centre = el?.position ?? el?.point ?? el?.center ?? el?.derived?.position
    if (!Array.isArray(centre)) return undefined
    const [dx, dy] = attachment.offset ?? [0, 0]
    return [centre[0] + dx, centre[1] + dy]
  }

  compass(c) {
    const node = { ...this.base(c, 'drawing', this.parentOf(c), 'parametric'), kind: 'note.north', props: { size: mm(c.size) }, ...toOcPoint(c.position) }
    const north = this.ofp.metadata?.northAngle
    if (typeof north === 'number' && north !== 0) node.rotation = angle(north)
    if (c.symbol) this.entry('changed', c.id, `compass symbol "${c.symbol}": drawn as OpenCalque's north arrow`)
    this.add(node)
  }

  // A door or window that stood in no wall in OpenCalque, kept whole in the
  // file's extension on the way to OFP: written back as it was.
  unhosted(node) {
    if (!isPlain(node) || node.type !== 'parametric' || !KINDS[node.kind]) {
      const id = isPlain(node) && typeof node.id === 'string' ? node.id : null
      return this.entry('lost', id, "a door or window kept in the file's opencalque extension that this converter cannot read: left out")
    }
    const layerName = this.ofp.extensions.opencalque.layers?.find((l) => l.id === node.layer)?.name
    const { level, layer, order, parent, id, ...rest } = node
    const el = { id, tags: layerName ? [`layer:${layerName}`] : undefined, level }
    this.add({ ...this.base(el, 'openings', this.parentOf(el), 'parametric'), ...rest, props: validProps(node.kind, node.props ?? {}, new Set()) })
  }

  scaleBar(b) {
    const length = mm(b.length)
    const centre = toOcPoint(b.position)
    const node = { ...this.base(b, 'drawing', this.parentOf(b), 'parametric'), kind: 'note.scalebar', props: { length, divisions: Math.max(1, Math.round(b.divisions ?? 4)) }, ...roundPoint(sub(centre, { x: length / 2, y: -50 })) }
    if (b.units) this.entry('changed', b.id, `scale bar units "${b.units}": OpenCalque labels it in metres`)
    this.add(node)
  }
}

// The props that come from OFP values, never from what an earlier conversion kept.
const OPENING_DERIVED = new Set(['width', 'height', 'sillHeight', 'type', 'hinge', 'slide', 'flip', 'angle', 'panes', 'leaves', 'opened'])
const STAIR_DERIVED = new Set(['width', 'steps', 'tread', 'before', 'gap', 'turn', 'height'])

// The props of a kind that are its own params with values its reader keeps.
function validProps(kind, props, except) {
  const out = {}
  for (const p of KINDS[kind]?.params ?? []) {
    if (except.has(p.key) || !(p.key in props)) continue
    const v = props[p.key]
    if (p.type === 'list' ? Array.isArray(v) : typeof v === typeof p.default && (!p.options || p.options.includes(v))) out[p.key] = v
  }
  return out
}

// Seats for a table of this length (mm): about one to each 600 mm of each long
// side, as OpenCalque's own examples have, and no more than its 450 mm chairs fit.
export function tableSeats(length) {
  const perSide = Math.max(1, Math.min(Math.round(length / 600), Math.floor(length / 450)))
  return 2 * perSide
}

const roundPoint = ({ x, y }) => ({ x: roundTo(x, 0.1), y: roundTo(y, 0.1) })
const ofpDir = (degrees) => [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]
const ofpScale = ([x, y], k) => [x * k, y * k]
const addOfp = ([x, y], [dx, dy]) => [x + dx, y + dy]
const centreOf = (ring) => {
  const xs = ring.map((p) => p[0])
  const ys = ring.map((p) => p[1])
  return toOcPoint([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2])
}

// Where a hosted item stands (spec section 18.3): along its wall's line, its
// back against the face it names, `distance` off it. Its centre and rotation,
// in OFP's frame, or null for a wall of no length.
export function hostedPlace(wall, item) {
  const [sx, sy] = wall.start
  const [ex, ey] = wall.end
  const len = Math.hypot(ex - sx, ey - sy)
  if (len < 1e-9) return null
  const d = [(ex - sx) / len, (ey - sy) / len]
  const along = item.host.anchor === 'end' ? len - item.host.position : item.host.position
  const left = item.host.face === 'left'
  const n = left ? [-d[1], d[0]] : [d[1], -d[0]]
  const out = (left ? wall.leftWidth : wall.rightWidth) + (item.host.distance ?? 0) + item.depth / 2
  const centre = [sx + d[0] * along + n[0] * out, sy + d[1] * along + n[1] * out]
  return [centre, ofpAngleOf([-n[0], -n[1]])]
}

// A ring that is a rectangle, in OpenCalque's frame: its first corner, its
// sides along its own x (w) and y (d), and its rotation. Null otherwise.
function rectangleOf(ring) {
  if (ring.length !== 4) return null
  let p = ring.map(toOcPoint)
  for (let i = 0; i < 4; i++) {
    const [e1, e2] = [sub(p[(i + 1) % 4], p[i]), sub(p[(i + 2) % 4], p[(i + 1) % 4])]
    if (Math.abs(e1.x * e2.x + e1.y * e2.y) > 1e-6 * length(e1) * length(e2) + 1e-9) return null
  }
  if (cross(sub(p[1], p[0]), sub(p[2], p[1])) < 0) p = [p[0], p[3], p[2], p[1]]
  const rotation = directionOf(p[0], p[1])
  return { at: roundPoint(p[0]), w: roundTo(length(sub(p[1], p[0])), 0.1), d: roundTo(length(sub(p[2], p[1])), 0.1), rotation }
}

// A chain of cubic Béziers (spec section 7.2) as points, 16 to a segment.
function flattenCurve(points, closed) {
  const out = []
  const n = points.length
  const segments = closed ? n : n - 1
  for (let i = 0; i < segments; i++) {
    const A = points[i]
    const B = points[(i + 1) % n]
    const [p0, p3] = [A.at, B.at]
    const p1 = [p0[0] + (A.out?.[0] ?? 0), p0[1] + (A.out?.[1] ?? 0)]
    const p2 = [p3[0] + (B.in?.[0] ?? 0), p3[1] + (B.in?.[1] ?? 0)]
    for (let k = 0; k < 16; k++) {
      const t = k / 16
      const u = 1 - t
      const f = (j) => u * u * u * p0[j] + 3 * u * u * t * p1[j] + 3 * u * t * t * p2[j] + t * t * t * p3[j]
      out.push([f(0), f(1)])
    }
  }
  if (!closed && n > 0) out.push(points[n - 1].at)
  return out
}

// A document id from a hash of something that names the input, such as its
// file name, so the same input gives the same id on every run: OpenCalque's
// ids are any string, and its own start "doc_". The hash is lowercase hex,
// as the command line writes it; anything else would give another id, so it
// is refused.
export function docIdFromHash(hex) {
  if (typeof hex !== 'string' || !/^[0-9a-f]{10,}$/.test(hex)) throw new TypeError('docIdFromHash takes a hash as lowercase hex, at least 10 digits')
  return `doc_${hex.slice(0, 10)}`
}

// A drawing's text as the command line writes it: two-space indent and a
// final newline.
export const serialiseOpenCalque = (doc) => `${JSON.stringify(doc, null, 2)}\n`

// The ordered lists as a document of format 18: each group of siblings, and
// the layers, given order keys in list order.
export function assemble(lists, docId) {
  const layerKeys = generateNKeysBetween(null, null, lists.layers.length)
  const layers = Object.fromEntries(lists.layers.map((l, i) => [l.id, { id: l.id, name: l.name, order: layerKeys[i] }]))
  const siblings = new Map()
  for (const node of lists.nodes) {
    const key = node.parent ?? ''
    if (!siblings.has(key)) siblings.set(key, [])
    siblings.get(key).push(node)
  }
  const nodes = {}
  for (const group of siblings.values()) {
    const keys = generateNKeysBetween(null, null, group.length)
    group.forEach((node, i) => {
      const { id, type, parent, ...rest } = node
      nodes[id] = { id, type, parent, order: keys[i], ...rest }
    })
  }
  const doc = { format: 'opencalque', version: FORMAT_VERSION, id: docId, name: lists.name, unit: 'mm', layers }
  if (lists.materials.length) doc.materials = Object.fromEntries(lists.materials.map((m) => [m.id, m]))
  doc.nodes = nodes
  if (Object.keys(lists.info ?? {}).length) doc.info = lists.info
  return doc
}
