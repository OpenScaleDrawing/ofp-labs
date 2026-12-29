// OpenCalque drawing → OFP file, and what could not be carried over.
//
// Only what OpenCalque's example drawings hold is converted; everything else
// is reported (README, "What is lost each way"). By default a drawing of an
// older format that OpenCalque would migrate as it opens, or of a newer
// format, is refused: open and save it there first. With `bestEffort` it is
// read as format 19 instead, with a warning for each reason it would have
// been refused; a version that is not a whole number from 1 up is still
// refused.

import { DOOR_OPERATIONS, KINDS, NAMED_MATERIALS, PATTERN_MATERIALS, SLIDING_DOORS, WINDOW_OPERATIONS, itemTypeOf } from './tables.mjs'
import { FORMAT_VERSION, childrenOf, course, hostOf, leavesOf, migrationNeeded, migrationReasons, newerFormat, openingSpan, resolveProps, sizeOf, versionProblem, wallSides } from './adapter.mjs'
import { entryOf, appOnlyEntries } from './entries.mjs'
import { BASELINE_DROP, angle, cross, hexColour, isOfpId, mmToM, place, rotate, roundTo, textCentreOffset, toOfpPoint, unit, sub } from './frame.mjs'

export class Refused extends Error {}

// An OFP file's text as the command line writes it: two-space indent and a
// final newline.
export const serialiseOfp = (ofp) => `${JSON.stringify(ofp, null, 2)}\n`

const isPlain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const m = mmToM
// OFP's default level height, in millimetres, for a level whose own is unusable
const DEFAULT_LEVEL_HEIGHT = 2400
const isLength = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0

export function toOfp(doc, { bestEffort = false } = {}) {
  if (!isPlain(doc) || doc.format !== 'opencalque' || !isPlain(doc.nodes) || !isPlain(doc.layers)) throw new Refused('this is not an OpenCalque drawing')
  const refuse = (why) => new Refused(`refused: ${why}. Open the drawing in OpenCalque and save it, then convert the saved file.`)
  const unreadable = versionProblem(doc)
  if (unreadable) throw refuse(unreadable)
  if (!bestEffort) {
    const why = migrationNeeded(doc)
    if (why) throw refuse(why)
    return new Converter(doc).run()
  }
  const warnings = []
  if (newerFormat(doc)) warnings.push({ kind: 'newer-format', version: doc.version, known: FORMAT_VERSION })
  for (const reason of migrationReasons(doc)) warnings.push({ kind: 'migration', reason })
  const result = new Converter(doc).run()
  return { ...result, warnings }
}

class Converter {
  constructor(doc) {
    this.doc = doc
    this.losses = []
    this.entries = []
    this.lists = { levels: [], walls: [], separators: [], openings: [], rooms: [], stairs: [], floorOpenings: [], worktops: [], items: [], shapes: [], labels: [], dimensions: [], compasses: [], scaleBars: [] }
    this.metadata = {}
    this.fallbackIds = 0
    // OpenCalque id → the OFP id written for it, where that is not the same
    this.ofpIds = new Map()
    this.unhosted = []
    // Each OFP wall's ends, and whether OpenCalque would join them (`joins: free` says not).
    this.wallEnds = new Map()
    // The OFP walls that are OpenCalque railings, which join railings only.
    this.railings = new Set()
  }

  // A line of the losses, and the same as report entries (src/entries.mjs):
  // kind 'lost', 'changed', 'info', or 'appOnly' (kept where only OpenCalque
  // reads it); ids an OpenCalque id, a list of them, or null for the file.
  // An element written under another OFP id is entered under that id.
  entry(kind, ids, what) {
    const list = ids === null || ids === undefined || ids === '' ? [] : [].concat(ids)
    this.losses.push(list.length ? `${list.join(', ')}: ${what}` : what)
    const one = (id) => {
      const e = entryOf(kind, id === null ? null : this.ofpIds.get(id) ?? id, what, list.length > 1 ? what : undefined)
      return kind === 'appOnly' ? { kind, app: 'opencalque', ...Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'kind')) } : e
    }
    if (!list.length) this.entries.push(one(null))
    for (const id of list) this.entries.push(one(id))
  }

  run() {
    const { doc } = this
    const pages = Object.values(doc.nodes).filter((n) => n.type === 'page').sort((a, b) => (a.order < b.order ? -1 : 1))
    const drawn = pages.filter((p) => leavesOf(doc, p.id).length > 0)
    const page = drawn[0] ?? pages[0]
    for (const other of pages) if (other !== page) this.entry('lost', other.id, `page "${other.name ?? other.id}" not converted: an OFP file holds one plan, so each page would be a file of its own`)

    const name = doc.name ?? page?.name
    if (name) this.metadata.name = name
    for (const key of ['author', 'client', 'project']) if (typeof doc.info?.[key] === 'string') this.metadata[key] = doc.info[key]
    if (doc.info?.address) this.entry('lost', null, 'the site address: OFP has no field for one')
    if (typeof page?.north === 'number' && page.north !== 0) this.metadata.northAngle = angle(page.north)

    const plans = this.levels(page)
    for (const plan of plans) for (const node of leavesOf(doc, plan.root.id)) this.node(node, plan)
    this.wallsLaidAgainst(plans)
    this.connections()

    const ofp = { openfloorplan: '0.0.1', metadata: { ...this.metadata, generator: { tool: 'ofp-labs opencalque converter (proof of concept)' } }, displayUnits: 'mm' }
    for (const [list, elements] of Object.entries(this.lists)) if (elements.length > 0) ofp[list] = elements
    ofp.extensions = { opencalque: { documentId: doc.id, formatVersion: doc.version, layers: Object.values(doc.layers).map(({ id, name, color }) => ({ id, name, ...(color ? { color } : {}) })), ...(this.unhosted.length ? { unhosted: this.unhosted } : {}) } }
    // OpenCalque → OFP is never complete: some losses are not listed
    // (README, "What is lost each way").
    // The file's own extension holds the openings entered above (`unhosted`)
    // and bookkeeping no one loses (`documentId`, `formatVersion`): not
    // entered again.
    const entries = [...this.entries, ...appOnlyEntries(ofp, 'opencalque', 'OpenCalque', { fileKeysNotEntered: ['documentId', 'formatVersion', 'unhosted'] })]
    return { ofp, losses: this.losses, entries, complete: false, warnings: [] }
  }

  // One OFP level per OpenCalque level, or one for a page that has none.
  levels(page) {
    const { doc } = this
    if (!page) return []
    const levelNodes = childrenOf(doc, page.id).filter((n) => n.type === 'level')
    // A height or slab that is not a number (as a drawing of another format
    // might hold) is left out, and OFP's default height applies.
    const unusable = (id, what) => this.entry('changed', id, `a ${what} that is not a number of millimetres: left out`)
    if (levelNodes.length === 0) {
      const wallHeight = page.wallHeight ?? 2500
      if (!isLength(wallHeight)) unusable(page.id, 'wall height')
      this.lists.levels.push({ id: page.id, name: page.name ?? 'Plan', ...(isLength(wallHeight) ? { height: m(wallHeight) } : {}) })
      return [{ root: page, level: undefined }]
    }
    let elevation = 0
    let previousHeight
    return levelNodes.map((node, i) => {
      const height = isLength(node.height) ? node.height : undefined
      if (height === undefined) unusable(node.id, 'level height')
      const slab = node.slab === undefined || (typeof node.slab === 'number' && Number.isFinite(node.slab)) ? node.slab : undefined
      if (node.slab !== undefined && slab === undefined) unusable(node.id, 'level slab')
      if (previousHeight !== undefined) elevation += previousHeight + (slab ?? 0)
      previousHeight = height ?? DEFAULT_LEVEL_HEIGHT
      const level = { id: node.id, ...(node.name ? { name: node.name } : {}), elevation: m(elevation), ...(height !== undefined ? { height: m(height) } : {}) }
      if (i === 0 && slab) level.extensions = { opencalque: { slab } }
      this.lists.levels.push(level)
      for (const other of childrenOf(doc, page.id)) if (i === 0 && other.type !== 'level') this.entry('lost', other.id, 'on a page that holds levels: left out')
      return { root: node, level: node.id }
    })
  }

  // The properties every element shares: id, name, level, layer tag, style.
  common(node, plan, { level = true, style = true } = {}) {
    const el = { id: isOfpId(node.id) ? node.id : this.ofpIds.get(node.id) ?? `oc-${++this.fallbackIds}` }
    if (el.id !== node.id) this.ofpIds.set(node.id, el.id)
    if (typeof node.name === 'string' && node.name) el.name = node.name
    if (level && plan.level) el.level = plan.level
    const layer = node.layer !== undefined ? this.doc.layers[node.layer] : undefined
    if (layer) el.tags = [`layer:${layer.name}`]
    if (style) {
      const stroke = hexColour(node.style?.stroke) ?? hexColour(layer?.color)
      const fill = hexColour(node.style?.fill)
      if (stroke || fill) el.style = { ...(stroke ? { stroke } : {}), ...(fill ? { fill } : {}) }
    }
    return el
  }

  node(node, plan) {
    switch (node.type) {
      case 'wall': return this.wall(node, plan)
      case 'divider': return this.divider(node, plan)
      case 'room': return this.room(node, plan)
      case 'parametric': return this.parametric(node, plan)
      case 'instance': return this.instance(node, plan)
      case 'line': return this.shape(node, plan, { kind: 'polyline', points: [toOfpPoint(node.a), toOfpPoint(node.b)] })
      case 'polyline': return this.polyline(node, plan)
      case 'rect': return this.shape(node, plan, { kind: 'polygon', outer: rectCorners(node).map(toOfpPoint) })
      case 'ellipse': return this.ellipse(node, plan)
      case 'text': return this.text(node, plan)
      case 'dimension': return this.dimension(node, plan)
      case 'slab': return node.hole === true ? this.hole(node, plan) : this.entry('lost', node.id, `${UNMAPPED.slab}: OFP has no equivalent, left out`)
      case 'annotation': return this.annotation(node, plan)
      default: return this.entry('lost', node.id, `${UNMAPPED[node.type] ?? `a ${node.type}`}: OFP has no equivalent, left out`)
    }
  }

  wall(node, plan) {
    // A wall of an older format can take its thickness from a wall type, which
    // this converter does not read: with none of its own it has no faces.
    if (!(typeof node.thickness === 'number' && Number.isFinite(node.thickness))) return this.entry('lost', node.id, 'a wall with no thickness of its own (from a wall type of an older format): left out')
    const { left, right } = wallSides(node)
    const common = this.common(node, plan, { style: false })
    const finish = this.finish(node.material)
    const ext = {}
    if (node.joins) ext.joins = node.joins
    if (node.edges) ext.edges = node.edges
    if (node.material) ext.material = node.material
    // A railing of posts or glass is an open wall (spec section 14.3), glass
    // being its material; a solid one is a low wall, and its style is kept so
    // that it comes back a railing.
    const railing = node.railing === true ? node.railingStyle ?? 'solid' : null
    if (railing) {
      ext.railing = railing
      if (railing === 'solid') this.entry('changed', node.id, 'a solid railing (a balustrade of solid panels): written as a wall, as OFP calls a solid balustrade a low wall; OFP joins it to the walls it meets and lets it bound rooms, as OpenCalque does not')
    }
    // OFP 0.0.1 has no curved walls: a curved one becomes a chain of straight
    // walls along its arc, the first keeping its id and, in its extension, the bulge.
    const points = node.bulge ? arcPoints(node.a, node.b, node.bulge) : [node.a, node.b]
    if (node.bulge) {
      ext.bulge = node.bulge
      this.entry('changed', node.id, `a curved wall (bulge ${node.bulge} mm): drawn as ${points.length - 1} straight walls along its arc`)
    }
    for (let i = 0; i < points.length - 1; i++) {
      const el = { ...common, id: i === 0 ? common.id : `${common.id}-${i + 1}`, start: toOfpPoint(points[i]), end: toOfpPoint(points[i + 1]), leftWidth: m(left), rightWidth: m(right) }
      if (typeof node.height === 'number') el.height = m(node.height)
      if (finish) el.material = finish
      if (railing === 'glass' || railing === 'posts') el.construction = 'open'
      if (railing === 'glass' && !finish?.material) el.material = { ...(finish ?? {}), material: 'glass' }
      if (i === 0 && Object.keys(ext).length) el.extensions = { opencalque: ext }
      this.lists.walls.push(el)
      if (railing) this.railings.add(el)
      this.wallEnds.set(el, { start: i === 0 && node.joins?.a === 'free', end: i === points.length - 2 && node.joins?.b === 'free' })
    }
  }

  // OpenCalque joins walls whose ends meet, and a wall ending on another's side,
  // without storing it. OFP joins only what a connection states (spec section
  // 14.5: walls with none are drawn as if free), so each join is written: a
  // corner where two ends meet, a T where an end lies on another wall's line.
  // Walls laid against each other are not joined, nor an end OpenCalque marks free.
  connections() {
    const walls = this.lists.walls
    const same = (p, q) => Math.abs(p[0] - q[0]) < 5e-5 && Math.abs(p[1] - q[1]) < 5e-5
    const ends = (w) => [['start', w.start], ['end', w.end]].filter(([at]) => !this.wallEnds.get(w)?.[at])
    const dir = (w) => {
      const len = Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1])
      return [(w.end[0] - w.start[0]) / len, (w.end[1] - w.start[1]) / len, len]
    }
    const alongside = (p, q) => {
      const [dx, dy, len] = dir(p)
      const [ex, ey] = dir(q)
      if (Math.abs(dx * ey - dy * ex) > 1e-3) return false
      const t = (pt) => (pt[0] - p.start[0]) * dx + (pt[1] - p.start[1]) * dy
      const [a, b] = [t(q.start), t(q.end)].sort((x, y) => x - y)
      return Math.min(len, b) - Math.max(0, a) > 0.001
    }
    const connect = (w, c) => (w.connections ??= []).push(c)
    for (let i = 0; i < walls.length; i++) {
      for (let j = 0; j < walls.length; j++) {
        const [p, q] = [walls[i], walls[j]]
        if (i === j || p.level !== q.level || alongside(p, q)) continue
        // A railing joins railings only: against a wall it stops flat.
        if (this.railings.has(p) !== this.railings.has(q)) continue
        for (const [at, point] of ends(p)) {
          const meets = ends(q).find(([, other]) => same(point, other))
          if (meets && i < j) connect(p, { at, to: q.id, toEnd: meets[0] })
          if (meets) continue
          const [dx, dy, len] = dir(q)
          const along = (point[0] - q.start[0]) * dx + (point[1] - q.start[1]) * dy
          const off = Math.abs((point[0] - q.start[0]) * dy - (point[1] - q.start[1]) * dx)
          if (off < 5e-4 && along > 1e-4 && along < len - 1e-4) connect(p, { at, to: q.id })
        }
      }
    }
    // Extension data last, after the core properties.
    for (const w of walls) {
      if (!w.connections || !w.extensions) continue
      const { extensions } = w
      delete w.extensions
      w.extensions = extensions
    }
  }

  // Walls laid face to face are one built-up wall to OpenCalque: a door cuts
  // them all. OFP has no such wall, so they stay separate, and are reported.
  wallsLaidAgainst(plans) {
    for (const plan of plans) {
      const walls = leavesOf(this.doc, plan.root.id).filter((n) => n.type === 'wall' && !n.bulge && Number.isFinite(n.thickness))
      for (let i = 0; i < walls.length; i++) {
        for (let j = i + 1; j < walls.length; j++) {
          const [p, q] = [walls[i], walls[j]]
          const c = course(p)
          if (c.length < 1e-6 || Math.abs(cross(c.d, unit(sub(q.b, q.a)))) > 1e-3) continue
          const [qa, qb] = [c.project(q.a), c.project(q.b)]
          const along = [Math.max(0, Math.min(qa.along, qb.along)), Math.min(c.length, Math.max(qa.along, qb.along))]
          if (along[1] - along[0] < 1) continue
          const ps = wallSides(p)
          const qs = wallSides(q)
          const sameWay = qb.along > qa.along
          const qLeft = sameWay ? qa.across - qs.left : qa.across - qs.right
          const qRight = sameWay ? qa.across + qs.right : qa.across + qs.left
          if (Math.abs(qLeft - ps.right) <= 0.5 || Math.abs(qRight + ps.left) <= 0.5) {
            const through = leavesOf(this.doc, plan.root.id).filter((n) => [p.id, q.id].includes(hostOf(this.doc, n)?.id)).map((n) => n.id)
            this.entry('changed', [p.id, q.id], `walls laid against each other, one built-up wall in OpenCalque: kept as separate walls${through.length ? `; ${through.join(', ')} cut${through.length === 1 ? 's' : ''} both in OpenCalque, only its own wall in OFP` : ''}`)
          }
        }
      }
    }
  }

  divider(node, plan) {
    this.lists.separators.push({ ...this.common(node, plan, { style: false }), start: toOfpPoint(node.a), end: toOfpPoint(node.b) })
    if (node.through?.length) this.entry('changed', node.id, 'a curved divider, drawn straight')
  }

  room(node, plan) {
    const el = { ...this.common(node, plan, { style: false }), point: toOfpPoint(node) }
    const finish = this.finish(node.material, node.style?.fill)
    if (finish) el.floorFinish = finish
    const ext = {}
    for (const key of ['size', 'showArea', 'showPerimeter', 'showSize', 'open', 'ceiling', 'system', 'decimal', 'material']) if (node[key] !== undefined) ext[key] = node[key]
    if (Object.keys(ext).length) el.extensions = { opencalque: ext }
    this.lists.rooms.push(el)
  }

  // A material as an OFP finish: its family from its hatching pattern, or its
  // name, and its colour.
  finish(materialId, fill) {
    const material = materialId === undefined ? undefined : this.doc.materials?.[materialId]
    const name = material?.name?.toLowerCase() ?? ''
    const family = PATTERN_MATERIALS[material?.pattern?.kind] ?? NAMED_MATERIALS.find((n) => name.includes(n))
    const color = hexColour(fill) ?? hexColour(material?.fill)
    if (!family && !color) return undefined
    return { ...(family ? { material: family } : {}), ...(color ? { color } : {}) }
  }

  parametric(node, plan) {
    const role = KINDS[node.kind]?.role
    if (role === 'opening') return this.opening(node, plan)
    if (role === 'stair') return this.stair(node, plan)
    if (role === 'compass') return this.compass(node, plan)
    if (role === 'scaleBar') return this.scaleBar(node, plan)
    if (role === 'levelMark') return this.levelMark(node, plan)
    if (role === 'worktop' || role === 'floorOpening') return this.outlined(node, plan, role)
    return this.item(node, plan)
  }

  item(node, plan) {
    const row = KINDS[node.kind]
    const el = this.common(node, plan)
    const size = sizeOf(node.kind, node.props)
    if (!row || !size) {
      el.type = 'other'
      el.name ??= node.kind
      el.position = toOfpPoint(node)
      el.width = 0.5
      el.depth = 0.5
      this.entry('changed', node.id, `${node.kind}: a kind this converter does not know; written as an "other" item, 0.5 × 0.5 m, at its insertion point`)
    } else {
      const props = resolveProps(node.kind, node.props)
      el.type = itemTypeOf(node.kind, props)
      if (row.name && !el.name) el.name = row.name
      el.position = toOfpPoint(place(size.centre, node))
      el.width = m(size.w)
      el.depth = m(size.d)
      if (row.height) el.height = m(props[row.height])
      const parts = node.kind === 'arch.baseunit' ? baseUnitParts(props) : []
      if (parts.length) this.entry('changed', node.id, `a base unit with its ${parts.join(' and ')}: written as a kitchen cabinet only`)
    }
    this.placement(el, node)
    el.vendor = 'opencalque'
    el.catalogId = node.kind
    el.extensions = { opencalque: { props: node.props ?? {} } }
    this.lists.items.push(el)
  }

  placement(el, node) {
    if (node.rotation) el.rotation = angle(node.rotation)
    if (node.flipX) el.mirror = true
    if (typeof node.z === 'number' && node.z !== 0) el.elevation = m(node.z)
  }

  // A worktop or a ceiling or floor opening: its box as an outline.
  outlined(node, plan, role) {
    const size = sizeOf(node.kind, node.props)
    const [x0, y0] = [size.centre.x - size.w / 2, size.centre.y - size.d / 2]
    const corners = [[x0, y0], [x0 + size.w, y0], [x0 + size.w, y0 + size.d], [x0, y0 + size.d]].map(([x, y]) => toOfpPoint(place({ x, y }, node)))
    const el = { ...this.common(node, plan, { style: false }), polygon: { outer: corners } }
    const props = resolveProps(node.kind, node.props)
    if (role === 'worktop') {
      el.elevation = m(props.height)
      el.thickness = m(props.thickness)
      this.lists.worktops.push(el)
    } else {
      if (props.type !== 'Floor opening') this.entry('changed', node.id, `a "${props.type}": written as a floor opening in this plan's floor`)
      this.lists.floorOpenings.push(el)
    }
    el.extensions = { opencalque: { kind: node.kind, props: node.props ?? {} } }
  }

  // A slab that is a hole in the floor (format 19): a floor opening, its outline exactly.
  hole(node, plan) {
    const el = { ...this.common(node, plan, { style: false }), polygon: { outer: node.points.map(toOfpPoint) } }
    if (node.inside !== undefined) el.extensions = { opencalque: { inside: node.inside } }
    this.lists.floorOpenings.push(el)
  }

  compass(node, plan) {
    const props = resolveProps(node.kind, node.props)
    const el = { ...this.common(node, plan), position: toOfpPoint(node), size: m(props.size) }
    const r = angle(node.rotation ?? 0)
    if (this.metadata.northAngle === undefined && r !== 0) this.metadata.northAngle = r
    else if ((this.metadata.northAngle ?? 0) !== r) this.entry('changed', node.id, "a north arrow turned otherwise than the page's north: OFP compasses point to the file's north")
    el.extensions = { opencalque: { kind: node.kind, props: node.props ?? {} } }
    this.lists.compasses.push(el)
  }

  scaleBar(node, plan) {
    const props = resolveProps(node.kind, node.props)
    const length = Math.max(1, props.length)
    const el = { ...this.common(node, plan), position: toOfpPoint(place({ x: length / 2, y: -50 }, node)), length: m(length), divisions: Math.max(1, Math.round(props.divisions)) }
    if (node.rotation) this.entry('changed', node.id, 'a turned scale bar: OFP scale bars are horizontal')
    el.extensions = { opencalque: { props: node.props ?? {} } }
    this.lists.scaleBars.push(el)
  }

  // A level mark on the plan: its text as a label. The symbol is lost.
  levelMark(node, plan) {
    const props = resolveProps(node.kind, node.props)
    const size = Math.max(1, props.size)
    const textSize = size * 0.55
    const offset = textCentreOffset(props.level, textSize)
    const centre = place({ x: size * 0.75 + offset.x, y: size * 0.2 + offset.y }, node)
    const el = { ...this.common(node, plan, { style: false }), text: props.level, size: m(textSize), position: toOfpPoint(centre) }
    if (node.rotation) el.rotation = angle(node.rotation)
    el.extensions = { opencalque: { kind: node.kind, props: node.props ?? {} } }
    this.lists.labels.push(el)
    this.entry('changed', node.id, 'a level mark: its text kept as a label, its symbol left out')
  }

  // A placed component: an "other" item of the component's name, the size of
  // what the component draws. Its drawing is not carried.
  instance(node, plan) {
    const component = this.doc.nodes[node.component]
    if (component?.type !== 'component') return this.entry('lost', node.id, 'a placement of a missing component: left out')
    if (node.of !== undefined) return this.entry('lost', node.id, 'a door or window tag: left out')
    const box = componentBounds(this.doc, component.id)
    if (!box) return this.entry('lost', node.id, `a placement of "${component.name ?? component.id}", which draws nothing: left out`)
    const k = node.scale ?? 1
    const [sx, sy] = [k * (node.scaleX ?? 1), k * (node.scaleY ?? 1)]
    const centre = { x: ((box.x0 + box.x1) / 2) * sx, y: ((box.y0 + box.y1) / 2) * sy }
    const el = { ...this.common(node, plan), type: 'other', name: component.name ?? component.id }
    el.position = toOfpPoint(place(centre, node))
    el.width = m(Math.max(1, (box.x1 - box.x0) * Math.abs(sx)))
    el.depth = m(Math.max(1, (box.y1 - box.y0) * Math.abs(sy)))
    if (typeof component.height === 'number') el.height = m(component.height)
    this.placement(el, node)
    el.extensions = { opencalque: { component: component.id } }
    this.lists.items.push(el)
    this.entry('changed', node.id, `a placement of the component "${component.name ?? component.id}": written as an "other" item of its size; its drawing is left out`)
  }

  shape(node, plan, geometry) {
    this.lists.shapes.push({ ...this.common(node, plan), ...geometry })
  }

  polyline(node, plan) {
    let points = node.points
    if (node.smooth === true) points = catmullRom(points, !!node.closed)
    const pts = points.map(toOfpPoint).filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1])
    const polygon = node.closed && pts.length >= 3
    // a line left out is only lost: nothing is said about how it would have been drawn
    if (!polygon && pts.length < 2) return this.entry('lost', node.id, 'a line of fewer than two distinct points: left out')
    if (node.smooth) this.entry('changed', node.id, node.smooth === true ? 'a smooth curve: flattened into straight segments' : 'a spline: drawn through its control points')
    if (polygon) {
      if (pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop()
      return this.shape(node, plan, { kind: 'polygon', outer: pts })
    }
    this.shape(node, plan, { kind: 'polyline', points: pts })
  }

  ellipse(node, plan) {
    const geometry = { kind: 'ellipse', center: toOfpPoint({ x: node.cx, y: node.cy }), radiusX: m(node.rx), radiusY: m(node.ry) }
    if (node.rotation) geometry.rotation = angle(node.rotation)
    if (typeof node.from === 'number' && typeof node.to === 'number' && node.from !== node.to) {
      // OpenCalque counts arcs from the x axis, OFP from 12 o'clock; both clockwise.
      let sweep = node.to - node.from
      if (sweep <= 0) sweep += 360
      geometry.startAngle = angle(node.from + 90)
      geometry.sweep = roundTo(sweep, 0.001)
    }
    this.shape(node, plan, geometry)
  }

  label(node, plan, text, size, anchor, rotation, align, colour) {
    const centre = textCentreOffset(text, size, align)
    const el = { ...this.common(node, plan, { style: false }), text, size: m(size), position: toOfpPoint(place(centre, { ...anchor, rotation })) }
    if (rotation) el.rotation = angle(rotation)
    if (colour) el.style = { fill: colour }
    return el
  }

  text(node, plan) {
    // OpenCalque draws text in its stroke colour.
    const layer = node.layer !== undefined ? this.doc.layers[node.layer] : undefined
    const colour = hexColour(node.style?.stroke) ?? hexColour(layer?.color)
    const el = this.label(node, plan, node.text, node.size, node, node.rotation ?? 0, node.align, colour)
    const ext = { anchor: 'baselineStart', at: toOfpPoint(node) }
    for (const key of ['align', 'font', 'bold', 'spans']) if (node[key] !== undefined) ext[key] = node[key]
    el.extensions = { opencalque: ext }
    if (/\{(date|page|pages|document)\}/.test(node.text)) this.entry('changed', node.id, 'a text with placeholders: written as it stands, not filled in')
    this.lists.labels.push(el)
  }

  dimension(node, plan) {
    // OpenCalque's offset is positive to the right of a→b, OFP's to the left.
    const el = { ...this.common(node, plan), from: toOfpPoint(node.a), to: toOfpPoint(node.b), offset: m(-node.offset) }
    const ext = {}
    for (const key of ['text', 'dimensionStyle', 'size', 'unit', 'decimals', 'showUnit', 'decimal', 'textPosition']) if (node[key] !== undefined) ext[key] = node[key]
    if (Object.keys(ext).length) el.extensions = { opencalque: ext }
    if (node.text !== undefined) this.entry('changed', node.id, 'a dimension with text of its own: OFP dimensions show the measured value')
    this.lists.dimensions.push(el)
  }

  // A leader note: the leader as a line, and its text as a label at its tail.
  annotation(node, plan) {
    this.shape({ ...node, id: `${node.id}-leader` }, plan, { kind: 'polyline', points: [toOfpPoint(node.a), toOfpPoint(node.b)] })
    const layer = node.layer !== undefined ? this.doc.layers[node.layer] : undefined
    const colour = hexColour(node.style?.stroke) ?? hexColour(layer?.color)
    const size = node.size ?? 250
    const leftward = node.b.x < node.a.x
    const anchor = { x: node.b.x + (leftward ? -1 : 1) * size * 0.3, y: node.b.y + BASELINE_DROP * size }
    this.lists.labels.push(this.label(node, plan, node.text ?? '', size, anchor, 0, leftward ? 'right' : 'left', colour))
    this.entry('changed', node.id, 'a leader note: its leader drawn as a straight line with no arrow, its text as a label')
  }

  opening(node, plan) {
    const host = hostOf(this.doc, node)
    if (!host || host.bulge) {
      // OpenCalque lets a door or window stand in no wall; an OFP opening needs
      // one. It is kept whole in the file's extension, so it can come back.
      this.unhosted.push({ ...node, ...(plan.level ? { level: plan.level } : {}) })
      return this.entry('appOnly', node.id, host ? `${node.kind} in a curved wall: OFP 0.0.1 has none, kept in the file's extension only` : `${node.kind} standing in no wall: OFP openings need one, kept in the file's extension only`)
    }
    const props = resolveProps(node.kind, node.props)
    const span = openingSpan(node)
    const c = course(host)
    const [t0, t1] = span.map((p) => c.project(p).along)
    const el = { ...this.common(node, plan, { level: false, style: false }), wall: host.id }
    if (el.tags && host.layer === node.layer) delete el.tags

    const leaf = rotate({ x: 0, y: props.flip ? -1 : 1 }, node.rotation ?? 0)
    const side = cross(c.d, leaf) > 0 ? 'right' : 'left'
    // The jamb at the opening's own x = 0 (OpenCalque's insertion point), and the
    // other, each as the wall end it is nearer.
    const [nearStart, farEnd] = t0 <= t1 ? ['start', 'end'] : ['end', 'start']
    const jamb = (atZero) => (atZero ? nearStart : farEnd)

    if (node.kind === 'arch.door') {
      const op = DOOR_OPERATIONS[props.type]
      el.kind = op.kind
      if (op.operation) {
        el.operation = op.operation
        if (op.operation === 'sliding') el.leaves = Math.min(4, Math.max(2, Math.round(props.leaves)))
        else el.leaves = op.leaves
        if (op.glazed) el.glazed = true
        if (props.type === 'Single') el.hingeEnd = jamb(props.hinge === 'Left')
        if (SLIDING_DOORS.has(props.type)) el.hingeEnd = jamb(props.slide === 'Left')
        // A garage door, written as a pocket door because OpenCalque has none (to-opencalque.mjs).
        if (props.type === 'Pocket' && ['verticalSliding', 'rollUp'].includes(node.meta?.ofp?.risingDoor)) {
          el.operation = node.meta.ofp.risingDoor
          delete el.hingeEnd
        }
        el.swingSide = side
        if (op.operation === 'swing' && props.angle !== 90) el.openAngle = props.angle
        if (op.operation === 'sliding') el.openFraction = roundTo(Math.min(100, Math.max(0, props.opened)) / 100, 0.001)
        if (props.type === 'Double' && props.split !== 50) this.entry('changed', node.id, 'a double door with unequal leaves: drawn with equal leaves')
      }
      el.height = m(props.height)
      if (props.sillHeight !== 0) el.sillHeight = m(props.sillHeight)
    } else if (node.kind === 'arch.window' && ['door', 'gate'].includes(node.meta?.ofp?.glazedDoor)) {
      // A glazed swing door, written as a window from the floor because
      // OpenCalque glazes only its sliding doors (to-opencalque.mjs): a door
      // again, a leaf for each pane.
      el.kind = node.meta.ofp.glazedDoor
      el.operation = 'swing'
      el.leaves = Math.max(1, Math.round(props.panes))
      el.glazed = true
      if (el.leaves === 1) el.hingeEnd = jamb(props.hinge === 'Left')
      el.swingSide = side
      el.height = m(props.height)
      if (props.sillHeight !== 0) el.sillHeight = m(props.sillHeight)
      this.entry('changed', node.id, 'a window from the floor marked as a glazed door (as this converter writes one): written back as a glazed swing door, a leaf for each pane')
    } else if (node.kind === 'arch.window') {
      el.kind = 'window'
      el.operation = WINDOW_OPERATIONS[props.type]
      el.leaves = Math.max(1, Math.round(props.panes))
      el.swingSide = side
      if ((props.type === 'Casement' || props.type === 'Tilt and turn') && el.leaves % 2 === 1) el.hingeEnd = jamb(props.hinge === 'Left')
      if (props.type === 'Casement' || props.type === 'Tilt and turn') el.openFraction = roundTo(Math.min(1, Math.max(0, props.angle / 90)), 0.001)
      if (props.type === 'Sliding') el.openFraction = roundTo(Math.min(100, Math.max(0, props.opened)) / 100, 0.001)
      el.height = m(props.height)
      if (props.sillHeight !== 900) el.sillHeight = m(props.sillHeight)
    } else {
      el.kind = 'doorway'
      el.height = m(props.height)
      el.sillHeight = m(props.sillHeight)
    }
    el.position = m((t0 + t1) / 2)
    el.width = m(Math.abs(t1 - t0))
    el.extensions = { opencalque: { kind: node.kind, props: node.props ?? {} } }
    this.lists.openings.push(el)
  }

  stair(node, plan) {
    // first, so the entries below name the element by its OFP id
    const el = { ...this.common(node, plan, { level: false, style: false }) }
    const p = resolveProps(node.kind, node.props)
    const w = Math.max(1, p.width)
    const t = Math.max(1, p.tread)
    const count = (v) => (Number.isFinite(v) ? Math.min(500, Math.max(1, Math.round(v))) : 1)
    const turn = ((p.turn === 'Left') !== !!node.flipX) ? 'left' : 'right'
    const flight = (n) => ({ type: 'flight', risers: n + 1, length: m(n * t) })
    let segments
    if (node.kind === 'arch.stair') segments = [flight(count(p.steps))]
    else if (node.kind === 'arch.stair.l') {
      const n1 = count(p.before)
      segments = [flight(n1), { type: 'landing', turn, angle: 90 }, flight(count(p.steps - n1))]
    } else {
      const n1 = count(p.steps / 2)
      const gap = Math.max(0, p.gap)
      segments = [flight(n1), { type: 'landing', turn, angle: 90 }, { type: 'landing', turn, angle: 90, ...(gap > 0 ? { width: m(w + gap) } : {}) }, flight(count(p.steps - n1))]
      if (gap > 0) this.entry('changed', node.id, `a U stair with a ${gap} mm gap between its flights: OFP does not say where its second flight sits on the wider landing, so a reader may draw it centred`)
    }
    if (p.goes === 'Down') this.entry('changed', node.id, 'a stair drawn going down: written going up from this plan')
    if (plan.level) {
      el.from = plan.level
      const levels = this.lists.levels
      const next = levels[levels.findIndex((l) => l.id === plan.level) + 1]
      if (next) el.to = next.id
      else el.rise = m(p.height)
    } else el.rise = m(p.height)
    el.start = toOfpPoint(place({ x: w / 2, y: 0 }, node))
    el.direction = angle(node.rotation ?? 0)
    el.width = m(w)
    el.segments = segments
    el.extensions = { opencalque: { kind: node.kind, props: node.props ?? {} } }
    this.lists.stairs.push(el)
  }
}

// What each node type with no OFP home is, for the loss report.
const UNMAPPED = {
  paper: 'a paper (a printed sheet with its title block)',
  table: 'a schedule',
  camera: 'a camera view',
  sun: 'a sun study',
  elevation: 'an elevation or section',
  planview: 'a plan view',
  mosaic: 'a mosaic of views',
  autodimensions: 'automatic dimensions',
  link: 'a link between two objects',
  radialDimension: 'a radius dimension',
  angleDimension: 'an angle dimension',
  construction: 'a construction line',
  gridline: 'a grid line',
  image: 'an image',
  slab: 'a slab',
  viewline: 'a view line',
}

// What of a base unit is not its cabinet: what is set in its worktop, and an
// appliance behind its front.
function baseUnitParts(props) {
  const top = props.worktop !== false && props.top !== 'Nothing' ? props.top.toLowerCase() : null
  const front = props.fronts === 'Oven' || props.fronts === 'Dishwasher' ? props.fronts.toLowerCase() : null
  return [top, front].filter(Boolean)
}

function rectCorners(node) {
  return [{ x: 0, y: 0 }, { x: node.width, y: 0 }, { x: node.width, y: node.height }, { x: 0, y: node.height }].map((p) => place(p, { x: node.x, y: node.y, rotation: node.rotation ?? 0 }))
}

// A uniform Catmull-Rom curve through the points, its ends repeated (OpenCalque's
// `smoothPoints`), as straight segments: 8 to each span.
function catmullRom(points, closed) {
  const n = points.length
  if (n < 3) return points
  const at = (i) => (closed ? points[(i + n) % n] : points[Math.max(0, Math.min(n - 1, i))])
  const out = []
  const spans = closed ? n : n - 1
  for (let i = 0; i < spans; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    for (let k = 0; k < 8; k++) {
      const t = k / 8
      const f = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t)
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) })
    }
  }
  if (!closed) out.push(points[n - 1])
  return out
}

// The box, in the component's own frame, of what a component draws.
function componentBounds(doc, componentId) {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  const take = (p) => {
    box.x0 = Math.min(box.x0, p.x)
    box.y0 = Math.min(box.y0, p.y)
    box.x1 = Math.max(box.x1, p.x)
    box.y1 = Math.max(box.y1, p.y)
  }
  for (const node of leavesOf(doc, componentId)) {
    if (node.type === 'rect') rectCorners(node).forEach(take)
    else if (node.type === 'ellipse') {
      const r = ((node.rotation ?? 0) * Math.PI) / 180
      const hx = Math.hypot(node.rx * Math.cos(r), node.ry * Math.sin(r))
      const hy = Math.hypot(node.rx * Math.sin(r), node.ry * Math.cos(r))
      take({ x: node.cx - hx, y: node.cy - hy })
      take({ x: node.cx + hx, y: node.cy + hy })
    } else if (node.type === 'line') [node.a, node.b].forEach(take)
    else if (node.type === 'polyline') node.points.forEach(take)
    else if (node.type === 'parametric') {
      const size = sizeOf(node.kind, node.props)
      if (size) [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([i, j]) => take(place({ x: size.centre.x + (i * size.w) / 2, y: size.centre.y + (j * size.d) / 2 }, node)))
    }
  }
  return box.x0 <= box.x1 && box.y0 <= box.y1 ? box : null
}

// Points along a curved wall's middle line, from a to b: a circular arc whose
// middle stands `bulge` off the chord, positive to the right of a→b on screen.
// One straight piece for every 15 degrees of arc, at least two.
function arcPoints(a, b, bulge) {
  const chord = Math.hypot(b.x - a.x, b.y - a.y)
  const s = Math.min(Math.abs(bulge), chord / 2)
  const radius = (chord * chord) / 4 / (2 * s) + s / 2
  const d = { x: (b.x - a.x) / chord, y: (b.y - a.y) / chord }
  const out = { x: -d.y * Math.sign(bulge), y: d.x * Math.sign(bulge) }
  const centre = { x: (a.x + b.x) / 2 + out.x * (s - radius), y: (a.y + b.y) / 2 + out.y * (s - radius) }
  const from = Math.atan2(a.y - centre.y, a.x - centre.x)
  // The arc is never more than half a circle; it turns the way that passes the
  // middle point, which stands off the chord on the bulging side.
  const size = 2 * Math.asin(Math.min(1, chord / 2 / radius))
  const towards = (t) => ({ x: centre.x + radius * Math.cos(t), y: centre.y + radius * Math.sin(t) })
  const apex = { x: (a.x + b.x) / 2 + out.x * s, y: (a.y + b.y) / 2 + out.y * s }
  const mid = towards(from + size / 2)
  const sweep = Math.hypot(mid.x - apex.x, mid.y - apex.y) < 1e-6 * radius + 1e-6 ? size : -size
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 12)))
  const pts = [a]
  for (let i = 1; i < n; i++) {
    const t = from + (sweep * i) / n
    pts.push({ x: roundTo(centre.x + radius * Math.cos(t), 0.1), y: roundTo(centre.y + radius * Math.sin(t), 0.1) })
  }
  pts.push(b)
  return pts
}
