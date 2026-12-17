// OpenCalque drawing → OFP file, and what could not be carried over.
//
// The rules are the TASK mapping's, narrowed to what OpenCalque's example
// drawings hold (README, "What is lost each way"). A drawing of an older format
// that OpenCalque would migrate as it opens is refused: open and save it there
// first.

import { DOOR_OPERATIONS, KINDS, NAMED_MATERIALS, ONE_WAY_DOORS, PATTERN_MATERIALS, WINDOW_OPERATIONS, itemTypeOf } from './tables.mjs'
import { course, hostOf, leavesOf, migrationNeeded, openingSpan, resolveProps, rootOf, sizeOf, wallSides, childrenOf } from './adapter.mjs'
import { angle, cross, hexColour, isOfpId, mmToM, place, rotate, roundTo, textCentreOffset, toOfpPoint, unit, sub, length } from './frame.mjs'

export class Refused extends Error {}

const isPlain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const m = mmToM

export function toOfp(doc) {
  if (!isPlain(doc) || doc.format !== 'opencalque' || !isPlain(doc.nodes) || !isPlain(doc.layers)) throw new Refused('this is not an OpenCalque drawing')
  const why = migrationNeeded(doc)
  if (why) throw new Refused(`refused: ${why}. Open the drawing in OpenCalque and save it, then convert the saved file.`)
  return new Converter(doc).run()
}

class Converter {
  constructor(doc) {
    this.doc = doc
    this.losses = []
    this.lists = { levels: [], walls: [], separators: [], openings: [], rooms: [], stairs: [], items: [], shapes: [], labels: [], dimensions: [], compasses: [], scaleBars: [] }
    this.metadata = {}
  }

  lose(id, what) {
    this.losses.push(id ? `${id}: ${what}` : what)
  }

  run() {
    const { doc } = this
    const pages = Object.values(doc.nodes).filter((n) => n.type === 'page').sort((a, b) => (a.order < b.order ? -1 : 1))
    const drawn = pages.filter((p) => leavesOf(doc, p.id).length > 0)
    const page = drawn[0] ?? pages[0]
    for (const other of pages) if (other !== page) this.lose(other.id, `page "${other.name ?? other.id}" not converted: an OFP file holds one plan, so each page would be a file of its own`)

    const name = doc.name ?? page?.name
    if (name) this.metadata.name = name
    for (const key of ['author', 'client', 'project']) if (typeof doc.info?.[key] === 'string') this.metadata[key] = doc.info[key]
    if (doc.info?.address) this.lose(null, 'the site address: OFP has no field for one')
    if (typeof page?.north === 'number' && page.north !== 0) this.metadata.northAngle = angle(page.north)

    const plans = this.levels(page)
    for (const plan of plans) for (const node of leavesOf(doc, plan.root.id)) this.node(node, plan)
    this.wallsLaidAgainst(plans)

    const ofp = { openfloorplan: '0.0.1', metadata: { ...this.metadata, generator: { tool: 'ofp-labs opencalque converter (proof of concept)' } }, displayUnits: 'mm' }
    for (const [list, elements] of Object.entries(this.lists)) if (elements.length > 0) ofp[list] = elements
    ofp.extensions = { opencalque: { documentId: doc.id, formatVersion: doc.version, layers: Object.values(doc.layers).map(({ id, name, color }) => ({ id, name, ...(color ? { color } : {}) })) } }
    return { ofp, losses: this.losses }
  }

  // One OFP level per OpenCalque level, or one for a page that has none.
  levels(page) {
    const { doc } = this
    if (!page) return []
    const levelNodes = childrenOf(doc, page.id).filter((n) => n.type === 'level')
    if (levelNodes.length === 0) {
      this.lists.levels.push({ id: page.id, name: page.name ?? 'Plan', height: m(page.wallHeight ?? 2500) })
      return [{ root: page, level: undefined }]
    }
    let elevation = 0
    let previous
    return levelNodes.map((node, i) => {
      if (previous) elevation += previous.height + (node.slab ?? 0)
      previous = node
      const level = { id: node.id, ...(node.name ? { name: node.name } : {}), elevation: m(elevation), height: m(node.height) }
      if (i === 0 && node.slab) level.extensions = { opencalque: { slab: node.slab } }
      this.lists.levels.push(level)
      for (const other of childrenOf(doc, page.id)) if (i === 0 && other.type !== 'level') this.lose(other.id, 'on a page that holds levels: left out')
      return { root: node, level: node.id }
    })
  }

  // The properties every element shares: id, name, level, layer tag, style.
  common(node, plan, { level = true, style = true } = {}) {
    const el = { id: isOfpId(node.id) ? node.id : `oc-${this.lists.levels.length}-${Object.keys(this.doc.nodes).indexOf(node.id)}` }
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
      default: return this.other(node, plan)
    }
  }

  // Filled in by the drawing layer; until then everything else is reported.
  other(node) {
    this.lose(node.id, `${node.type}: not converted`)
  }

  wall(node, plan) {
    const { left, right } = wallSides(node)
    const el = { ...this.common(node, plan, { style: false }), start: toOfpPoint(node.a), end: toOfpPoint(node.b), leftWidth: m(left), rightWidth: m(right) }
    if (typeof node.height === 'number') el.height = m(node.height)
    const finish = this.finish(node.material)
    if (finish) el.material = finish
    if (node.bulge) this.lose(node.id, 'a curved wall, drawn straight along its chord')
    const ext = {}
    if (node.joins) ext.joins = node.joins
    if (node.edges) ext.edges = node.edges
    if (node.material) ext.material = node.material
    if (Object.keys(ext).length) el.extensions = { opencalque: ext }
    this.lists.walls.push(el)
  }

  // Walls laid face to face are one built-up wall to OpenCalque: a door cuts
  // them all. OFP has no such wall, so they stay separate, and are reported.
  wallsLaidAgainst(plans) {
    for (const plan of plans) {
      const walls = leavesOf(this.doc, plan.root.id).filter((n) => n.type === 'wall' && !n.bulge)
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
            this.lose(`${p.id}, ${q.id}`, 'walls laid against each other, one built-up wall in OpenCalque: kept as separate walls')
          }
        }
      }
    }
  }

  divider(node, plan) {
    this.lists.separators.push({ ...this.common(node, plan, { style: false }), start: toOfpPoint(node.a), end: toOfpPoint(node.b) })
    if (node.through?.length) this.lose(node.id, 'a curved divider, drawn straight')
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
    this.lose(node.id, `${node.kind}: not converted`)
  }

  opening(node, plan) {
    const host = hostOf(this.doc, node)
    if (!host) return this.lose(node.id, `${node.kind} in no wall: left out`)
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
        if (ONE_WAY_DOORS.has(props.type)) el.hingeEnd = jamb(props.slide === 'Left')
        el.swingSide = side
        if (op.operation === 'swing' && props.angle !== 90) el.openAngle = props.angle
        if (op.operation === 'sliding') el.openFraction = roundTo(Math.min(100, Math.max(0, props.opened)) / 100, 0.001)
        if (props.type === 'Double' && props.split !== 50) this.lose(node.id, 'a double door with unequal leaves: drawn with equal leaves')
      }
      el.height = m(props.height)
      if (props.sillHeight !== 0) el.sillHeight = m(props.sillHeight)
    } else if (node.kind === 'arch.window') {
      el.kind = 'window'
      el.operation = WINDOW_OPERATIONS[props.type]
      el.leaves = Math.max(1, Math.round(props.panes))
      el.swingSide = side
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
      if (gap > 0) this.lose(node.id, `a U stair with a ${gap} mm gap between its flights: OFP does not say where its second flight sits on the wider landing, so a reader may draw it centred`)
    }
    if (p.goes === 'Down') this.lose(node.id, 'a stair drawn going down: written going up from this plan')
    const el = { ...this.common(node, plan, { level: false, style: false }) }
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
