// OFP file → OpenCalque drawing, and what could not be carried over.
//
// `toOpenCalque` builds ordered lists of layers, materials and nodes;
// `assemble` gives them order keys and makes the document. The lists are what a
// converter inside OpenCalque would turn into operations instead.
//
// Always format 19, for OpenCalque 2.30 or later: its published schema accepts
// no other. Its railings (`railing`, `railingStyle`) need 2.30.

import { generateNKeysBetween } from '../vendor/fractional-indexing/index.js'
import { ITEM_KINDS, KINDS, MANY_TO_ONE, MATERIAL_PATTERNS, SLIDING_DOORS, article, doorTypeOf, itemTypeOf, typeWords, windowTypeOf } from './tables.mjs'
import { FORMAT_VERSION, middleAcross, sizeOf } from './adapter.mjs'
import { entryOf } from './entries.mjs'
import { add, angle, cross, directionOf, length, mToMm, ofpAngleOf, place, rightOf, rotate, roundTo, scale, sub, textCentreOffset, toOcPoint, toOfpPoint, unit, unplace } from './frame.mjs'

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
    if (free.length) this.entry('changed', el.id, `its tags (${free.map((t) => `"${t}"`).join(', ')}) are not converted: OpenCalque has no tags${free.some((t) => t.startsWith('status:')) ? ', so its renovation status (new, existing or to be demolished) is lost' : ''}`)
    const foreign = Object.keys(el.extensions ?? {}).filter((k) => k !== 'opencalque')
    if (foreign.length) this.entry('changed', el.id, `the data other software keeps on it (${foreign.join(', ')}) is not converted`, { key: 'other-extensions' })
    if (el.confidence !== undefined) this.entry('changed', el.id, 'how sure its measurements are (its confidence) is not converted')
    return node
  }

  run() {
    const { ofp } = this
    const meta = isPlain(ofp.metadata) ? ofp.metadata : {}
    const name = typeof meta.name === 'string' && meta.name ? meta.name : 'Untitled'
    const info = {}
    for (const key of ['author', 'client', 'project']) if (typeof meta[key] === 'string') info[key] = meta[key]
    const other = Object.keys(meta).filter((k) => !KNOWN_METADATA.includes(k))
    if (other.length) this.entry('lost', null, `the file's ${listWords(other.map((k) => `"${k}"`))} ${other.length === 1 ? 'entry' : 'entries'} in its metadata ${other.length === 1 ? 'is' : 'are'} not converted: OpenCalque keeps only a drawing's name, author, client and project`)
    const ids = (list) => list.map((e, i) => (typeof e?.id === 'string' ? e.id : `${i}`))
    if (ofp.views?.length) this.entry('lost', null, `the plan's saved views (${ofp.views.map((v) => v.name ?? v.id).join(', ')}) are not converted: OpenCalque has no views of this kind`, { elements: ids(ofp.views) })
    if (ofp.images?.length) this.entry('lost', null, `${ofp.images.length === 1 ? 'an image' : `${ofp.images.length} images`} placed on the plan (${ids(ofp.images).join(', ')}) ${ofp.images.length === 1 ? 'is' : 'are'} not converted`, { elements: ids(ofp.images) })

    this.page = this.add({ id: this.fresh('page_1'), type: 'page', parent: null, name })
    if (typeof meta.northAngle === 'number' && meta.northAngle !== 0) this.page.north = meta.northAngle
    this.levels()
    this.groupItems()

    for (const w of ofp.walls ?? []) this.wall(w)
    for (const s of ofp.separators ?? []) this.add({ ...this.base(s, 'separators', this.parentOf(s), 'divider'), a: toOcPoint(s.start), b: toOcPoint(s.end) })
    for (const r of ofp.rooms ?? []) this.room(r)
    this.floors()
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
        else if (gap < 0) this.entry('changed', l.id, 'this level starts below the top of the level under it: OpenCalque stacks it directly on top of that level')
      }
      if (l.offset && (l.offset[0] !== 0 || l.offset[1] !== 0)) this.entry('changed', l.id, `this level is drawn shifted on the plan (by ${l.offset[0]} m across and ${l.offset[1]} m up) so that it sits beside the others: OpenCalque draws every level in place, one above the other, so the shift is dropped`)
      if (l.footprint) this.entry('changed', l.id, "the level's footprint (the outline of its floor) is not converted")
      if (l.cutHeight !== undefined) this.entry('changed', l.id, "the level's cut height (the height its plan is drawn at) is not converted")
      this.levelIds.set(l.id, node.id)
      previous = { e, height }
    }
    if (sorted[0].e !== 0) this.entry('changed', sorted[0].l.id, `the lowest level is at ${sorted[0].e} m: OpenCalque always puts its lowest level at 0`)
    this.levelOf = new Map(sorted.map(({ l, e }) => [this.levelIds.get(l.id), { e, height: l.height ?? 2.4, cut: l.cutHeight ?? 1.2, id: l.id, name: l.name }]))
    this.firstLevel = this.levelIds.get(sorted[0].l.id)
  }

  parentOf(el) {
    if (this.levelIds.size === 0) return this.page.id
    return this.levelIds.get(el.level) ?? this.firstLevel
  }

  // Items OpenCalque draws as part of another, found before anything is
  // written: the chairs a table draws for itself, and an oven built into a tall
  // kitchen cabinet. Each such item gets no object of its own; `partOf` holds its
  // entry: 'changed', as it is still drawn, or 'lost' for a chair its table has no
  // room for. Items another tool made count; only OpenCalque's own, which go back
  // as they were, do not.
  groupItems() {
    this.partOf = new Map()
    this.seats = new Map()
    this.tallUnits = new Map()
    this.notes = new Map()
    const items = (this.ofp.items ?? []).filter((i) => isPlain(i) && typeof i.id === 'string' && Array.isArray(i.position) && !i.host && i.vendor !== 'opencalque')
    const note = (id, text) => this.notes.set(id, [...(this.notes.get(id) ?? []), text])
    // Where a point of the plan is in an item's own frame, as `item` writes it:
    // its box from (0, 0), x along its width (a table's length).
    const frameOf = (i, kind, props) => {
      const size = sizeOf(kind, props)
      const t = { x: 0, y: 0, rotation: angle(i.rotation ?? 0), flipX: !!i.mirror }
      return { ...sub(toOcPoint(i.position), place(size.centre, t)), rotation: t.rotation, flipX: t.flipX }
    }
    for (const unit of items.filter((i) => i.type === 'kitchenCabinet' && typeof i.height === 'number' && i.height >= TALL_UNIT)) {
      const [w, d] = [mm(unit.width), mm(unit.depth)]
      const frame = frameOf(unit, 'arch.tallunit', { width: w, depth: d })
      const oven = items.find((o) => {
        if (o.type !== 'oven' || this.partOf.has(o.id) || this.parentOf(o) !== this.parentOf(unit)) return false
        const p = unplace(toOcPoint(o.position), frame)
        const turned = Math.abs(angle((o.rotation ?? 0) - (unit.rotation ?? 0)))
        return p.x > 0 && p.x < w && p.y > 0 && p.y < d && (turned < 1 || turned > 359) && (o.elevation ?? 0) + (o.height ?? 0) <= unit.height
      })
      const sections = []
      if (oven) {
        // A tall unit's sections go up from its plinth, the last sharing what
        // the others leave (OpenCalque's sections.ts).
        const below = mm(oven.elevation ?? 0) - PLINTH
        if (below >= 50) sections.push({ type: 'Door', height: below })
        sections.push({ type: 'Oven', height: mm(oven.height ?? 0.6) }, { type: 'Door', height: 0 })
        this.partOf.set(oven.id, ['changed', `an oven built into the tall kitchen cabinet "${unit.id}": OpenCalque draws it as a section of that tall unit, not as an object of its own`])
      }
      this.tallUnits.set(unit.id, sections)
    }
    for (const table of items.filter((i) => ITEM_KINDS[i.type]?.kind === 'furn.table').map(lengthways)) {
      const [length, width] = [mm(table.width), mm(table.depth)]
      const frame = frameOf(table, 'furn.table', { length, width })
      const near = items
        .filter((c) => c.type === 'diningChair' && !this.partOf.has(c.id) && this.parentOf(c) === this.parentOf(table))
        .map((c) => ({ c, p: unplace(toOcPoint(c.position), frame) }))
        .filter(({ p }) => p.x >= 0 && p.x <= length && p.y > -CHAIR_REACH && p.y < width + CHAIR_REACH && Math.min(p.y, width - p.y) <= Math.min(p.x, length - p.x))
      if (!near.length) continue
      // OpenCalque's table draws floor(seats / 2) chairs along each long side,
      // whatever else is there, the k-th at (k + 0.5) × length / that many from
      // its end (warehouse furniture.json, furn.table): it cannot be drawn
      // without them. So it draws the plan's chairs at its long sides, as many
      // to each side as the fuller side has and fit, and they are left out as
      // objects: drawn as well, they would be doubled. Chairs at its ends,
      // where it draws none, stay objects: a chair is at the edge it is nearest,
      // or furthest past.
      const sides = [near.filter(({ p }) => p.y < width / 2), near.filter(({ p }) => p.y >= width / 2)].map((side) => side.sort((a, b) => a.p.x - b.p.x))
      const n = Math.max(1, Math.min(Math.max(...sides.map((side) => side.length)), Math.floor(length / CHAIR_WIDTH)))
      this.seats.set(table.id, 2 * n)
      for (const side of sides) {
        side.slice(n).forEach(({ c }) => this.partOf.set(c.id, ['lost', `a dining chair at the table "${table.id}": OpenCalque's table draws its own chairs, and has room for ${n} on this side, so this one is left out`]))
        side.slice(0, n).forEach(({ c, p }, k) => {
          const off = Math.round(Math.abs(p.x - ((k + 0.5) * length) / n))
          this.partOf.set(c.id, ['changed', `a dining chair at the table "${table.id}": OpenCalque's table always draws its own chairs, so this one is drawn by the table${off ? `, ${off} mm from where the plan puts it` : ''}, not as an object of its own`])
        })
      }
      if (2 * n !== near.length) note(table.id, `OpenCalque's table draws as many chairs on each long side: ${2 * n} in all, where the plan has ${near.length}`)
    }
    // Hobs and sinks set in a worktop (`fitted`). A sink is a whole unit, as
    // its body forms the sides of its bowls (OpenCalque's kitchen.ts,
    // sinkSolids): in a run of kitchen cabinets it takes the run's depth, and
    // the run is cut round it. A hob needs no body: it is a unit with nothing
    // under its worktop. The worktop they are set in is cut round them.
    this.setIn = []
    this.sinkFit = new Map()
    this.runCuts = new Map()
    // The height of the worktop each sink is set in, by the sink's id: one standing
    // on the floor with a worktop over it is set in that worktop too.
    this.standing = new Map()
    for (const i of items) {
      const spec = ITEM_KINDS[i.type]
      const e = typeof i.elevation === 'number' ? i.elevation : 0
      if (spec?.props?.fronts !== 'None') continue
      const sink = spec.props.top === 'Sink'
      const centre = toOcPoint(i.position), half = { x: mm(i.width) / 2, y: mm(i.depth) / 2 }
      const ground = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => toOfpPoint(place({ x: x * half.x, y: y * half.y }, { ...centre, rotation: angle(i.rotation ?? 0) })))
      const over = sink && (this.ofp.worktops ?? []).find((w) => isPlain(w) && Array.isArray(w.polygon?.outer) && this.parentOf(w) === this.parentOf(i) && liesOver(ground, i.position, w.polygon.outer))
      if (!(e > 0) && !over) continue
      // Its rim is the worktop's top, whether it stands on the floor, gives no
      // height, or stops at the worktop's underside.
      const rim = e > 0 && typeof i.height === 'number' ? e + i.height : undefined
      const level = over && (over.elevation ?? 0.9)
      if (over && (rim === undefined || Math.abs(level - rim) <= (over.thickness ?? 0.03) + 0.005)) this.standing.set(i.id, level)
      const [w, d] = [mm(i.width), mm(i.depth)]
      const c = toOcPoint(i.position)
      const own = { x: c.x, y: c.y, rotation: angle(i.rotation ?? 0), flipX: !!i.mirror }
      let ring = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, y]) => toOfpPoint(place({ x, y }, own)))
      // The kitchen cabinets it stands in: one, or neighbours in a run, across
      // whose joint it stands. Each has its own frame; the first is the one the
      // sink is placed by.
      const runs = !sink ? [] : items.map((r) => {
        if (!['kitchenCabinet', 'kitchenIsland'].includes(r.type) || this.tallUnits.has(r.id) || (r.elevation ?? 0) > PLINTH_RAISED || this.parentOf(r) !== this.parentOf(i)) return null
        const [wc, dc] = [mm(r.width), mm(r.depth)]
        const frame = frameOf(r, 'arch.baseunit', { width: wc, depth: dc })
        const p = unplace(c, frame)
        const turned = Math.abs(angle((i.rotation ?? 0) - (r.rotation ?? 0))) % 180
        const across = (turned > 1 && turned < 179) || !!r.mirror
        const centred = p.x > 0 && p.x < wc
        if (!(p.y > 0 && p.y < dc) || !(centred || (!across && Math.min(wc, p.x + w / 2) - Math.max(0, p.x - w / 2) > 10))) return null
        return { r, wc, dc, frame, p, across, centred }
      }).filter(Boolean).sort((x, y) => Number(y.centred) - Number(x.centred))
      const [run] = runs
      if (run?.across) this.sinkFit.set(i.id, { across: run.r.id })
      else if (run) {
        // How far the run goes on either side: its neighbours as deep as it, in line.
        const inLine = runs.filter((o) => !o.across && Math.abs(o.dc - run.dc) < 5).map((o) => {
          const ends = [0, o.wc].map((x) => unplace(place({ x, y: 0 }, o.frame), run.frame))
          return { o, lo: Math.min(ends[0].x, ends[1].x), hi: Math.max(ends[0].x, ends[1].x) }
        })
        const a = Math.max(Math.min(...inLine.map(({ lo }) => lo)), run.p.x - w / 2), b = Math.min(Math.max(...inLine.map(({ hi }) => hi)), run.p.x + w / 2)
        const corner = place({ x: a, y: 0 }, run.frame)
        this.sinkFit.set(i.id, { x: corner.x, y: corner.y, rotation: run.frame.rotation, width: roundTo(b - a, 0.1), depth: run.dc, run: run.r.id })
        for (const { o } of inLine) {
          const [p, q] = [a, b].map((x) => unplace(place({ x, y: 0 }, run.frame), o.frame).x)
          const cuts = this.runCuts.get(o.r.id) ?? { spans: [], sinks: [] }
          cuts.spans.push([Math.max(0, Math.min(p, q)), Math.min(o.wc, Math.max(p, q))])
          cuts.sinks.push(i.id)
          this.runCuts.set(o.r.id, cuts)
        }
        ring = [[a, 0], [b, 0], [b, run.dc], [a, run.dc]].map(([x, y]) => toOfpPoint(place({ x, y }, run.frame)))
      }
      this.setIn.push({ id: i.id, what: sink ? 'sink' : 'hob', parent: this.parentOf(i), top: this.standing.get(i.id) ?? (sink ? e + (i.height ?? 0) : e), centre: i.position, ring })
    }
  }

  // A floor for a level above the lowest whose own walls close none of its
  // spaces, such as a mezzanine inside the walls of the level below: OpenCalque
  // makes a level's floor only under its walls and the spaces they close
  // (its document schema, "level"), so it would have none. OFP lays a level's
  // floor under its rooms (spec section 21.2); here it is drawn as slabs inside
  // the walls of lower levels that rise past this level's floor, less its
  // floor openings.
  floors() {
    if (!this.levelOf) return
    const walls = (this.ofp.walls ?? []).filter((w) => isPlain(w) && Array.isArray(w.start) && Array.isArray(w.end))
    const separators = (this.ofp.separators ?? []).filter((w) => isPlain(w) && Array.isArray(w.start) && Array.isArray(w.end))
    const levels = [...this.levelOf.entries()]
    levels.slice(1).forEach(([node, level]) => {
      const rooms = (this.ofp.rooms ?? []).filter((r) => Array.isArray(r.point) && this.parentOf(r) === node)
      if (!rooms.length) return
      // Railings close no room in OpenCalque.
      const own = [...walls.filter((w) => w.construction !== 'open'), ...separators].filter((w) => this.parentOf(w) === node)
      if (hasLoop(own.map((w) => [w.start, w.end]))) return
      const through = walls.filter((w) => w.construction !== 'open').filter((w) => {
        const under = this.levelOf.get(this.parentOf(w))
        return under && under.e < level.e && under.e + (typeof w.height === 'number' ? w.height : under.height) > level.e + 0.001
      })
      const outline = loopsOf(through.map((w) => [w.start, w.end])).find((ring) => rooms.some((r) => inRing(r.point, ring)))
      const where = level.name ? `the ${level.name} level` : 'this level'
      if (!outline) return this.entry('changed', level.id, `${where}: no walls of its own close its rooms, and no walls of the levels below that rise past its floor go round them, so OpenCalque draws no floor under its rooms`)
      const openings = (this.ofp.floorOpenings ?? []).filter((f) => this.parentOf(f) === node && Array.isArray(f.polygon?.outer)).map((f) => f.polygon.outer)
      const pieces = rectanglesOf(outline, openings) ?? (openings.length ? null : [outline])
      if (!pieces?.length) return this.entry('changed', level.id, `${where}: no walls of its own close its rooms, so OpenCalque would draw no floor under them, and the floor inside the walls below could not be drawn less its floor openings, which are not rectangles in line with those walls: no floor is drawn`)
      const thickness = this.nodes.find((n) => n.id === node)?.slab ?? 150
      for (const ring of pieces) this.add({ id: this.fresh(`${level.id}-floor`), type: 'slab', parent: node, layer: this.layerFor({}, 'floorOpenings'), points: ring.map(toOcPoint).map(roundPoint), thickness })
      this.entry('info', level.id, `${where}: no walls of its own close its rooms, so OpenCalque would draw no floor under them; a floor ${thickness} mm thick is drawn as ${pieces.length === 1 ? 'a slab' : `${pieces.length} slabs`} inside the walls of the level below that rise past it, less its floor openings`)
    })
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
      this.entry('changed', w.id, 'a wall whose thickness is split unequally either side of its line: OpenCalque has no such wall, so its line is moved to the middle (its faces stay where they are)')
    }
    if (!(node.thickness > 0)) {
      node.thickness = 1
      this.entry('changed', w.id, 'a wall with no thickness: drawn 1 mm thick')
    }
    Object.assign(node, { a, b })
    if (typeof w.height === 'number') node.height = mm(w.height)
    const material = this.materialFor(w.construction === 'open' ? w.material : this.wallFinish(w))
    if (material) node.material = material
    if (w.construction !== 'open' && w.extensions?.opencalque?.railing === 'solid') Object.assign(node, { railing: true, railingStyle: 'solid' })
    if (w.construction === 'open') {
      // OpenCalque's railing (2.27; its style 2.30) takes no door or window:
      // an open wall with a gate in it stays a wall.
      const hosted = (this.ofp.openings ?? []).filter((o) => o?.wall === w.id).map((o) => o.id)
      if (hosted.length) this.entry('changed', w.id, `an open wall (a railing or balustrade) with ${listWords(hosted.map((id) => `"${id}"`))} in it: OpenCalque's railings take no door or window, so it is drawn as a solid wall`)
      else {
        const glass = w.material?.material === 'glass'
        Object.assign(node, { railing: true, railingStyle: glass ? 'glass' : 'posts' })
        if (!glass) this.entry('changed', w.id, `an open wall (a railing or balustrade): drawn as OpenCalque's railing of posts, a metal handrail on posts with upright bars between them${w.material?.material && w.material.material !== 'metal' ? `, though the plan says it is made of ${w.material.material}` : ''}`)
      }
    }
    if (w.construction === 'open' && (w.leftFinish || w.rightFinish)) this.entry('changed', w.id, "the finishes of the wall's faces are not converted: OpenCalque gives a wall one material")
    this.add(node)
    this.walls.set(w.id, { node, ofp: w })
  }

  // The one finish OpenCalque gives a wall, where OFP can give one to each face
  // and say what the wall is made of besides. A plan is mostly looked at from
  // indoors, so it is the finish seen there: a face with none of its own shows
  // what the wall is made of. Where both faces are indoors and look different,
  // it is what the wall is made of, or, if that is not said, the finish of the
  // face that has one, or of the one with more of its length indoors.
  wallFinish(w) {
    const said = (f) => {
      const kept = Object.fromEntries(['material', 'color'].filter((k) => isPlain(f) && typeof f[k] === 'string').map((k) => [k, f[k]]))
      return Object.keys(kept).length ? kept : undefined
    }
    const [ownLeft, ownRight] = [said(w.leftFinish), said(w.rightFinish)]
    if (!ownLeft && !ownRight) return w.material
    const body = said(w.material)
    const [left, right] = [ownLeft ?? body, ownRight ?? body]
    const [inLeft, inRight] = this.indoorLengths(w)
    const same = (f, g) => (f?.material ?? '') === (g?.material ?? '') && (f?.color ?? '').toLowerCase() === (g?.color ?? '').toLowerCase()
    // A face with under a tenth of the other's length indoors is an outdoor one.
    const only = inLeft > 10 * inRight ? left : inRight > 10 * inLeft ? right : null
    const oneSided = inLeft > 10 * inRight || inRight > 10 * inLeft
    let used = body
    let why = 'what it is made of'
    if (same(left, right)) [used, why] = [left, 'the finish of both its faces']
    else if (oneSided) [used, why] = [only, 'the finish of the face in a room']
    else if (!used && (inLeft || inRight)) {
      if (left && right) [used, why] = [inRight > inLeft ? right : left, 'the finish of the face with more of its length indoors']
      else [used, why] = [left ?? right, 'the finish of the one face that has one']
    }
    const lost = [...new Set([left, right, body].filter((f) => f && !same(f, used)).map(finishWords))]
    if (lost.length || !same(left, right)) {
      const drawn = used ? `drawn in ${finishWords(used)} on both sides, ${why}` : `drawn with none${oneSided ? ', as the face in a room has none' : ''}`
      this.entry('changed', w.id, `OpenCalque gives a wall one material, so this one is ${drawn}${lost.length ? `; its ${listWords(lost)} ${lost.length === 1 ? 'is' : 'are'} left out` : ''}`)
    }
    return used
  }

  // How much of each face of a wall is in a room, in m: [left, right]; for a wall
  // in no room that is listed, how much is in any space the walls close.
  indoorLengths(w) {
    const parent = this.parentOf(w)
    this.indoors ??= new Map()
    if (!this.indoors.has(parent)) {
      const separators = (this.ofp.separators ?? []).filter((s) => isPlain(s) && isPoint(s.start) && isPoint(s.end) && this.parentOf(s) === parent).map(({ start, end }) => ({ start, end }))
      const walls = this.wallsRound(parent)
      // A level that starts a little higher has the rest of a split level's rooms.
      const e = this.levelOf?.get(parent)?.e
      const levels = new Set([parent, ...walls.map((v) => this.parentOf(v)).filter((id) => this.levelOf?.get(id)?.e > e)])
      const rooms = (this.ofp.rooms ?? []).filter((r) => isPlain(r) && isPoint(r.point) && levels.has(this.parentOf(r))).map((r) => r.point)
      this.indoors.set(parent, indoorsOf([...walls, ...separators], rooms))
    }
    const indoors = this.indoors.get(parent)
    const [dx, dy] = [w.end[0] - w.start[0], w.end[1] - w.start[1]]
    const long = Math.hypot(dx, dy)
    if (!(long > 0 && long < Infinity)) return [0, 0]
    const steps = Math.min(2000, Math.max(1, Math.round(long / indoors.cell)))
    const along = (width, inside) => {
      let n = 0
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps
        if (inside([w.start[0] + dx * t - (dy / long) * width, w.start[1] + dy * t + (dx / long) * width])) n++
      }
      return (n * long) / steps
    }
    const off = 2 * indoors.cell
    const faces = (inside) => [along((w.leftWidth ?? 0) + off, inside), along(-(w.rightWidth ?? 0) - off, inside)]
    const inRooms = faces(indoors.room)
    return inRooms[0] || inRooms[1] ? inRooms : faces(indoors.closed)
  }

  // The solid walls round a level's rooms: those that stand on it, rise past its
  // floor from below, or cross the height its plan is drawn at from a level that
  // starts a little higher (a split level).
  wallsRound(parent) {
    const level = this.levelOf?.get(parent)
    return (this.ofp.walls ?? []).filter((w) => {
      if (!isPlain(w) || w.construction === 'open' || !isPoint(w.start) || !isPoint(w.end)) return false
      const own = this.parentOf(w)
      if (own === parent) return true
      const other = this.levelOf?.get(own)
      if (!level || !other) return false
      return other.e < level.e ? other.e + (typeof w.height === 'number' ? w.height : other.height) > level.e + 0.001 : other.e <= level.e + level.cut
    })
  }

  room(r) {
    const node = { ...this.base(r, 'rooms', this.parentOf(r), 'room'), ...toOcPoint(r.point) }
    const material = this.materialFor(r.floorFinish)
    if (material) node.material = material
    if (r.use) this.entry('changed', r.id, `the room's use (${typeWords(r.use)}) is not converted: OpenCalque rooms have a name only`)
    this.add(node)
  }

  area(a) {
    const outer = a.polygon?.outer ?? []
    const node = { ...this.base(a, 'areas', this.parentOf(a), 'polyline'), points: outer.map(toOcPoint), closed: true }
    if (a.floorFinish?.color) node.style = { fill: a.floorFinish.color }
    this.add(node)
    this.entry('changed', a.id, 'an area (a named part of a floor with no walls round it): OpenCalque has no areas, so it is drawn as an outline, with its name as a text')
    if (a.name) this.textAt(a, 'areas', this.parentOf(a), a.name, 250, centreOf(outer), 0)
  }

  opening(o) {
    const host = this.walls.get(o.wall)
    const what = o.kind === 'window' ? 'a window' : o.kind === 'doorway' ? 'a doorway' : o.kind === 'gate' ? 'a gate' : 'a door'
    if (!host) return this.entry('lost', o.id, `${what} in the wall "${o.wall}", which was not converted: left out`)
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

    const lost = Object.keys(OPENING_PROPERTIES).filter((k) => o[k] !== undefined)
    let glazedDoor = false
    let risingDoor = false
    if (o.kind === 'window') {
      kind = 'arch.window'
      const { type, nearest } = windowTypeOf(o.operation)
      if (nearest) this.entry('changed', o.id, `${article(`${operationWords(o.operation)} window`)}: OpenCalque has no such window, so it is drawn as a fixed window, shut`)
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
      if (o.kind === 'gate') this.entry('changed', o.id, 'a gate: OpenCalque has no gates, so it is drawn as a door')
      const { type, nearest, rising } = doorTypeOf(o.operation, o.leaves ?? 1)
      // A glazed one becomes a window below, and is reported there, once.
      const glazedSwing = o.glazed && (type === 'Single' || type === 'Double')
      if (nearest && !glazedSwing) this.entry('changed', o.id, `${article(`${operationWords(o.operation)} ${o.kind === 'gate' ? 'gate' : 'door'}`)}: OpenCalque has no such door, so it is drawn as a ${type === 'Double' ? 'double' : 'single'} swing door`)
      if (rising) {
        // `meta` says what it was, so it can be read back as that.
        risingDoor = true
        this.entry('changed', o.id, `${article(`${o.operation === 'rollUp' ? 'roll-up' : 'up-and-over'} ${o.kind === 'gate' ? 'gate' : 'door'}`)}: OpenCalque has no such door, so it is drawn shut, as a pocket door, whose dashed outline beside it on the plan is where one would slide to`)
      }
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
      if (glazedSwing) {
        // OpenCalque glazes only its sliding doors: a glazed swing door is
        // written as a casement window from the floor, a pane for each leaf,
        // shut. `meta` (free-form data for tools, in OpenCalque's schema)
        // says it was a glazed door, so it can be read back as one.
        kind = 'arch.window'
        const panes = Math.max(1, Math.round(o.leaves ?? 1))
        for (const key of Object.keys(props)) if (key !== 'width') delete props[key]
        Object.assign(props, { type: 'Casement', panes, angle: 0, height: mm(o.height ?? 2), sillHeight: mm(o.sillHeight ?? 0), sill: 0 })
        if (panes % 2 === 1) props.hinge = hinged
        glazedDoor = true
        const door = o.kind === 'gate' ? 'gate' : 'door'
        this.entry('changed', o.id, nearest
          ? `${article(`glazed ${operationWords(o.operation)} ${door}`)}: written as a full-height window, because OpenCalque has no such ${door} and glazes only sliding doors; it has ${panes === 1 ? 'one glazed pane' : `${panes} glazed panes`}, drawn shut, and converted back to OFP it is a glazed swing ${door}`
          : `a glazed ${door}: written as a full-height window, because OpenCalque glazes only sliding doors; it has ${panes === 1 ? 'one glazed pane' : `${panes} glazed panes`}, drawn shut, and converted back to OFP it is a glazed door again`)
      } else if (o.glazed && type !== 'Sliding') this.entry('changed', o.id, `a glazed ${o.kind === 'gate' ? 'gate' : 'door'}: OpenCalque glazes only its sliding doors, and draws this one with solid leaves`)
    }
    if (lost.length) this.entry('changed', o.id, `${listWords(lost.map((k) => OPENING_PROPERTIES[k]))} ${lost.length === 1 ? 'is' : 'are'} not converted: OpenCalque's doors and windows have no setting for ${lost.length === 1 ? 'it' : 'them'}`)
    // What only OpenCalque knew (glazing, a double door's split…), kept on the way out.
    const kept = o.extensions?.opencalque?.kind === kind ? o.extensions.opencalque.props ?? {} : {}
    const node = { ...this.base(o, 'openings', wall.parent, 'parametric'), kind, props: { ...validProps(kind, kept, OPENING_DERIVED), ...props } }
    if (glazedDoor) node.meta = { ofp: { glazedDoor: o.kind === 'gate' ? 'gate' : 'door' } }
    if (risingDoor) node.meta = { ofp: { risingDoor: o.operation } }
    if (!o.tags?.some((t) => t.startsWith?.('layer:'))) node.layer = wall.layer
    const at = sub(centre, place({ x: width / 2, y: 0 }, { x: 0, y: 0, rotation }))
    Object.assign(node, roundPoint(at), rotation ? { rotation } : {})
    this.add(node)
  }

  stair(s) {
    const parent = typeof s.from === 'string' ? this.levelIds.get(s.from) ?? this.parentOf({}) : this.parentOf({})
    if (isPlain(s.from)) this.entry('changed', s.id, 'a staircase that starts on a landing of another staircase: OpenCalque cannot start one stair on another, so it is drawn from the floor of the first level')
    const w = mm(s.width)
    const segments = s.segments ?? []
    const flights = segments.filter((g) => g.type === 'flight')
    const fromLevel = this.ofp.levels?.find((l) => l.id === s.from) ?? this.ofp.levels?.[0]
    const toLevel = this.ofp.levels?.find((l) => l.id === s.to)
    const rise = toLevel ? (toLevel.elevation ?? 0) - (fromLevel?.elevation ?? 0) - (s.baseHeight ?? 0) : s.rise
    const height = typeof rise === 'number' && rise > 0 ? mm(rise) : 2700
    if (!(typeof rise === 'number' && rise > 0)) this.entry('changed', s.id, 'a staircase whose total rise is not given: drawn 2.7 m high')
    if (s.baseHeight) this.entry('changed', s.id, `a staircase that starts ${s.baseHeight} m above its floor: drawn starting from the floor`)
    if (s.finish || s.treadFinish) this.entry('changed', s.id, "the staircase's finishes are not converted")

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
      if (tread(segments[2]) !== props.tread) this.entry('changed', s.id, "flights whose treads are of different depths: OpenCalque gives a stair one tread depth, so both flights are drawn with the first flight's")
    } else if (segments.length === 4 && segments[0].type === 'flight' && quarter(segments[1]) && quarter(segments[2]) && segments[1].turn === segments[2].turn && segments[3].type === 'flight' && sameWidth(segments[0]) && sameWidth(segments[1]) && sameWidth(segments[3]) && treads(segments[0]) === Math.round((treads(segments[0]) + treads(segments[3])) / 2)) {
      kind = 'arch.stair.u'
      const gap = segments[2].width === undefined ? 0 : Math.max(0, mm(segments[2].width) - w)
      props = { width: w, steps: treads(segments[0]) + treads(segments[3]), tread: tread(segments[0]), gap, turn: turnOf(segments[1]) }
      if (tread(segments[3]) !== props.tread) this.entry('changed', s.id, "flights whose treads are of different depths: OpenCalque gives a stair one tread depth, so both flights are drawn with the first flight's")
    }
    const base = this.base(s, 'stairs', parent, 'parametric')
    if (kind) {
      props.height = height
      const node = { ...base, kind, props: { ...validProps(kind, s.extensions?.opencalque?.kind === kind ? s.extensions.opencalque.props ?? {} : {}, STAIR_DERIVED), ...props } }
      this.placeStair(node, toOcPoint(s.start), s.direction ?? 0, w)
      return this.add(node)
    }
    // Any other staircase: each flight a straight stair of its own, where the
    // segments before it put it and raised to the height they bring it to
    // (spec section 17.1: the rise is shared equally between all the risers),
    // and each landing a slab with its top at that height.
    const totalRisers = flights.reduce((n, f) => n + f.risers, 0) + segments.filter((g) => g.type === 'winder').reduce((n, g) => n + (g.risers ?? 0), 0)
    const perRiser = height / totalRisers
    // A slab drawn on a level that has a floor of its own takes the place of
    // that floor where it lies (OpenCalque's document schema, "slab"): a
    // landing there would leave a hole in the floor under it.
    const landingsDrawn = !(this.nodes.find((n) => n.id === parent)?.slab > 0)
    const skipped = []
    let at = [...s.start]
    let dir = s.direction ?? 0
    let width = s.width
    let risen = 0
    segments.forEach((g, i) => {
      const gw = g.width ?? s.width
      const top = roundTo(perRiser * risen, 0.1)
      if (g.type === 'flight') {
        const node = { ...(i === 0 ? base : { ...base, id: this.fresh(`${s.id}-${i}`) }), kind: 'arch.stair', props: { width: mm(gw), steps: treads(g), tread: tread(g), height: roundTo(perRiser * g.risers, 0.1), structure: 'Slab' } }
        this.placeStair(node, toOcPoint(at), dir, mm(gw))
        if (top > 0) node.z = top
        this.add(node)
        at = addOfp(at, ofpScale(ofpDir(dir), g.length))
        risen += g.risers
      } else if (g.type === 'landing' && (g.turn ?? 'none') === 'none') {
        const ahead = ofpScale(ofpDir(dir), g.length ?? 0)
        this.landing(s, i, base, landingsDrawn, skipped, top, at, dir, width, ahead)
        at = addOfp(at, ahead)
      } else {
        // A turn: from the inner corner of its entry edge, its exit edge runs
        // out across the new direction (spec section 17.1). A quarter landing
        // is as deep as its exit is wide.
        const sign = g.turn === 'left' ? -1 : 1
        if (g.type === 'landing') {
          if ((g.angle ?? 90) === 90) this.landing(s, i, base, landingsDrawn, skipped, top, at, dir, width, ofpScale(ofpDir(dir), gw))
          else skipped.push(i)
        }
        if (g.type === 'winder') risen += g.risers ?? 0
        const inner = addOfp(at, ofpScale(ofpDir(dir + 90 * sign), width / 2))
        dir = angle(dir + sign * (g.angle ?? 90))
        at = addOfp(inner, ofpScale(ofpDir(dir - 90 * sign), gw / 2))
      }
      width = gw
    })
    const landings = segments.filter((g) => g.type === 'landing').length
    const winders = segments.some((g) => g.type === 'winder')
    let said = `a staircase of ${flights.length} flight${flights.length === 1 ? '' : 's'}${landings ? ` and ${landings} landing${landings === 1 ? '' : 's'}` : ''}${winders ? ' with winders' : ''}: OpenCalque has no stair of this shape, so each flight is drawn as a straight stair of its own, starting at the height the flights before it reach, on a sloping slab (OpenCalque's "Slab" structure)`
    if (landings) said += skipped.length ? `; ${skipped.length === landings ? 'its landings are' : `${skipped.length} of its landings are`} left out, ${landingsDrawn ? 'as they turn by other than a quarter turn' : 'as a slab drawn on a level with a floor of its own would cut a hole in that floor'}` : '; each landing is drawn as a slab, its top at the landing\'s height'
    if (winders) said += '; its winders are left out'
    this.entry('changed', s.id, said)
  }

  // A landing of a staircase drawn in flights: a slab `ahead` deep from the
  // middle of its entry edge at `at`, as wide as that edge, its top `top` mm
  // above the floor.
  landing(s, i, base, drawn, skipped, top, at, dir, width, ahead) {
    if (!drawn) return skipped.push(i)
    const across = ofpScale(ofpDir(dir + 90), width / 2)
    const ring = [addOfp(at, ofpScale(across, -1)), addOfp(at, across), addOfp(addOfp(at, across), ahead), addOfp(addOfp(at, ofpScale(across, -1)), ahead)]
    this.add({ id: this.fresh(`${s.id}-landing-${i}`), type: 'slab', parent: base.parent, layer: base.layer, points: ring.map(toOcPoint).map(roundPoint), thickness: LANDING_THICKNESS, height: top })
  }

  // A stair's insertion point is the corner at its foot, where its first flight
  // starts on its left; OFP gives the middle of that edge.
  placeStair(node, start, direction, width) {
    const rotation = angle(direction)
    Object.assign(node, roundPoint(sub(start, rotate({ x: width / 2, y: 0 }, rotation))), rotation ? { rotation } : {})
  }

  // A worktop or a floor opening: a rectangle becomes OpenCalque's object. A
  // floor opening of any other outline is a slab that is a hole (`hole`, format
  // 19), its outline exactly. A worktop made of rectangles (an L-shaped one),
  // or a floor opening with holes made of rectangles, becomes one object for
  // each rectangle, side by side; any other outline, a closed line.
  outlined(el, list) {
    const parent = this.parentOf(el)
    const outer = el.polygon?.outer ?? []
    const holes = el.polygon?.holes ?? []
    const what = list === 'worktops' ? 'worktop' : 'floor opening'
    if (list === 'floorOpenings' && !holes.length && !rectangleOf(outer) && outer.length >= 3) {
      const inside = el.extensions?.opencalque?.inside
      return this.add({ ...this.base(el, list, parent, 'slab'), hole: true, points: outer.map(toOcPoint).map(roundPoint), ...(['below', 'cross', 'both'].includes(inside) ? { inside } : {}) })
    }
    // A hob or a sink set in this worktop is a unit with a worktop of its own,
    // at the same height (`fitted`): the worktop is cut round it, so that it
    // does not cover the sink's bowls or the hob's worktop.
    const top = el.elevation ?? 0.9
    const setIn = list === 'worktops' ? this.setIn.filter((u) => u.parent === parent && Math.abs(u.top - top) < 0.005 && liesOver(u.ring, u.centre, outer)) : []
    const plain = rectsOf(outer, holes)
    const cut = setIn.length ? rectsOf(outer, [...holes, ...setIn.map((u) => u.ring)]) : null
    const rects = cut ?? (plain?.length ? plain : null)
    const units = listWords(setIn.map((u) => `the ${u.what} unit "${u.id}"`))
    if (cut && !cut.length) return this.entry('lost', el.id, `the worktop is no bigger than ${units} set in it, which ${setIn.length === 1 ? 'has a worktop of its own' : 'have worktops of their own'}: left out`)
    if (setIn.length && !cut) this.entry('changed', el.id, `the worktop could not be cut round ${units}, as what would be left of it is not made of rectangles in line with it, so it is drawn whole and covers ${setIn.length === 1 ? 'that unit\'s own worktop' : 'their own worktops'}${setIn.some((u) => u.what === 'sink') ? ' and the sink\'s bowls' : ''}`)
    if (!rects) {
      this.add({ ...this.base(el, list, parent, 'polyline'), points: outer.map(toOcPoint), closed: true })
      if (holes.length) this.entry('changed', el.id, `the holes in the ${what}'s outline are not converted`)
      return this.entry('changed', el.id, `${article(what)} whose outline is not made of rectangles: OpenCalque's ${what}s are rectangles, so it is drawn as its outline only, ${list === 'worktops' ? 'with nothing in 3D' : 'which cuts no floor'}`)
    }
    if (cut) this.entry('changed', el.id, `the worktop is cut round ${units}, which ${setIn.length === 1 ? 'has a worktop of its own' : 'have worktops of their own'}, so it is drawn as ${rects.length === 1 ? 'one rectangular worktop' : `${rects.length} rectangular worktops`} beside ${setIn.length === 1 ? 'it' : 'them'}; converted back to OFP, ${rects.length === 1 ? 'it becomes one worktop' : `they become ${rects.length} worktops`}`)
    else if (rects.length > 1) this.entry('changed', el.id, `${article(what)} that is not a rectangle: OpenCalque's ${what}s are rectangles, so it is drawn as ${rects.length} of them side by side; converted back to OFP, they become ${rects.length} ${what}s`)
    const first = this.base(el, list, parent, 'parametric')
    rects.forEach((rect, k) => {
      const node = k === 0 ? first : { ...first, id: this.fresh(`${el.id}-${k + 1}`) }
      if (list === 'worktops') {
        Object.assign(node, { kind: 'arch.worktop', props: { width: rect.w, depth: rect.d, thickness: mm(el.thickness ?? 0.03), height: mm(el.elevation ?? 0.9) } }, rect.at, rect.rotation ? { rotation: rect.rotation } : {})
      } else {
        const centre = place({ x: rect.w / 2, y: rect.d / 2 }, { ...rect.at, rotation: rect.rotation })
        Object.assign(node, { kind: 'arch.slabopening', props: { type: 'Floor opening', width: rect.w, length: rect.d } }, roundPoint(centre), rect.rotation ? { rotation: rect.rotation } : {})
      }
      this.add(node)
    })
    if (list === 'worktops' && el.finish) this.entry('changed', el.id, "the worktop's finish is not converted")
  }

  item(given) {
    const i = lengthways(given)
    // Drawn by another object: a chair its table draws, an oven its tall unit holds.
    const part = this.partOf.get(i.id)
    if (part) return this.entry(part[0], i.id, part[1])
    let position = i.position
    let rotation = i.rotation ?? 0
    let parent = this.parentOf(i)
    const name = article(typeWords(i.type))
    if (i.host) {
      const host = this.walls.get(i.host.wall)
      const placed = host && hostedPlace(host.ofp, i)
      if (!placed) return this.entry('lost', i.id, `${name} fixed to the wall "${i.host.wall}", which was not converted: left out`)
      ;[position, rotation] = placed
      parent = host.node.parent
    }
    if (!Array.isArray(position)) return this.entry('lost', i.id, `${name} with no position: left out`)
    const own = i.vendor === 'opencalque' && KINDS[i.catalogId]?.role === 'item'
    const spec = own
      ? { kind: i.catalogId, props: validProps(i.catalogId, i.extensions?.opencalque?.props ?? {}, new Set()) }
      : this.tallUnits.has(i.id) ? { kind: 'arch.tallunit' } : isColumn(i) ? { kind: 'arch.column' } : ITEM_KINDS[i.type]
    const centre = toOcPoint(position)
    const [w, d] = [mm(i.width), mm(i.depth)]
    if (!spec) return this.box(i, parent, centre, w, d, rotation)
    const props = { ...(spec.props ?? {}) }
    const row = KINDS[spec.kind]
    const [shape, a, b] = row.box
    if (shape === 'corner' || shape === 'centre') {
      if (typeof a === 'string') props[a] = w
      if (typeof b === 'string') props[b] = d
    } else if (shape === 'diameter') props[a] = Math.max(w, d)
    else if (shape === 'cornerSofa') Object.assign(props, { length: w, returnLength: d })
    if (row.height && typeof i.height === 'number') props[row.height] = mm(i.height)
    let z = typeof i.elevation === 'number' && i.elevation !== 0 ? mm(i.elevation) : undefined
    if (!own) z = this.fitted(i, spec.kind, props, z)
    if (!own) setDoors(spec.kind, props)
    const size = sizeOf(spec.kind, props)
    const t = { x: 0, y: 0, rotation: angle(rotation), flipX: !!i.mirror }
    const node = { ...this.base(i, 'items', parent, 'parametric'), kind: spec.kind, props, ...roundPoint(sub(centre, place(size.centre, t))) }
    if (t.rotation) node.rotation = t.rotation
    if (i.mirror) node.flipX = true
    if (z !== undefined) node.z = z
    const fit = !own && this.sinkFit.get(i.id)
    if (fit && !fit.across) {
      Object.assign(node, roundPoint(fit))
      if (fit.rotation) node.rotation = fit.rotation
      else delete node.rotation
    }
    if (!own && this.runCuts.has(i.id)) return this.cutRun(i, node)
    if (!own && MANY_TO_ONE.has(i.type)) this.entry('changed', i.id, `${name}: drawn as ${(props.fronts === 'None' ? SET_IN[i.type] : undefined) ?? DRAWN_AS[i.type] ?? `OpenCalque's ${row.label.toLowerCase()}`}; converted back to OFP, it becomes ${article(typeWords(itemTypeOf(spec.kind, props)))}`)
    if (this.tallUnits.has(i.id) && !own) this.entry('changed', i.id, `a kitchen cabinet ${i.height} m high: drawn as OpenCalque's tall unit${this.tallUnits.get(i.id).length ? ', with the oven built into it' : ''}`)
    if (shape === 'at' && (Math.abs(size.w - w) > 1 || Math.abs(size.d - d) > 1)) this.entry('changed', i.id, `${name}: drawn at the size of OpenCalque's ${row.label.toLowerCase()}, not ${i.width} × ${i.depth} m as in the plan`)
    if (i.finish) this.entry('changed', i.id, "the item's finish (its material or color) is not converted")
    for (const note of this.notes.get(i.id) ?? []) this.entry('changed', i.id, note)
    this.add(node)
  }

  // A run of kitchen cabinets with a sink standing in it: the units either
  // side of each sink, along the run, as deep and high as the run.
  cutRun(i, node) {
    const { spans, sinks } = this.runCuts.get(i.id)
    const pieces = []
    let from = 0
    for (const [a, b] of [...spans].sort((p, q) => p[0] - q[0])) {
      if (a - from > 1) pieces.push([from, a])
      from = Math.max(from, b)
    }
    if (node.props.width - from > 1) pieces.push([from, node.props.width])
    const units = listWords(sinks.map((id) => `the sink unit "${id}"`))
    if (!pieces.length) return this.entry('lost', i.id, `a kitchen cabinet run taken up whole by ${units}, which ${sinks.length === 1 ? 'is a whole unit of its own' : 'are whole units of their own'}: left out`)
    const frame = { x: node.x, y: node.y, rotation: node.rotation ?? 0 }
    pieces.forEach(([a, b], k) => {
      const corner = roundPoint(place({ x: a, y: 0 }, frame))
      this.add({ ...node, ...(k === 0 ? {} : { id: this.fresh(`${i.id}-${k + 1}`) }), props: setDoors(node.kind, { ...node.props, width: roundTo(b - a, 0.1) }), x: corner.x, y: corner.y })
    })
    this.entry('changed', i.id, `the kitchen cabinet run is cut round ${units}, which ${sinks.length === 1 ? 'is a whole unit of its own' : 'are whole units of their own'}, so it is drawn as ${pieces.length === 1 ? 'one unit' : `${pieces.length} units`} beside ${sinks.length === 1 ? 'it' : 'them'}; converted back to OFP, the run comes back as ${pieces.length === 1 ? 'one cabinet' : `${pieces.length} cabinets`}`)
    if (i.finish) this.entry('changed', i.id, "the item's finish (its material or color) is not converted")
    for (const note of this.notes.get(i.id) ?? []) this.entry('changed', i.id, note)
  }

  // An item's props and height where OpenCalque's kind measures otherwise than
  // OFP, which gives the height of an item's underside (spec section 18): the
  // returned z, the height of its underside in OpenCalque.
  fitted(i, kind, props, z) {
    const e = typeof i.elevation === 'number' ? i.elevation : 0
    if (kind === 'arch.baseunit' && (props.top === 'Hob' || props.top === 'Sink')) {
      // Standing on the floor, a hob or a sink is a whole unit: OpenCalque's
      // base unit with a hob or a sink on its worktop, as high as it is.
      const standing = this.standing.get(i.id)
      if (!(e > 0) && standing === undefined) {
        delete props.fronts
        return z
      }
      // Raised, it is set in a worktop: a unit standing on the floor, its
      // height that of the worktop's top. A hob sits on that top, so it is the
      // hob's underside, and its unit has nothing under its worktop. A sink's
      // rim is the sink's top, and its unit is whole, its body forming the
      // sides of its bowls; in a cabinet run, as deep as the run (`groupItems`).
      props.height = mm(standing ?? (props.top === 'Sink' ? e + (i.height ?? 0) : e))
      props[props.top === 'Hob' ? 'hobWidth' : 'sinkWidth'] = props.width
      const fit = this.sinkFit.get(i.id)
      if (props.top === 'Sink' && !fit?.across) {
        delete props.fronts
        if (fit) Object.assign(props, { width: fit.width, depth: fit.depth, sinkWidth: Math.min(props.sinkWidth, fit.width) })
      }
      if (fit?.across) this.entry('changed', i.id, `a kitchen sink turned across the kitchen cabinet run "${fit.across}" it stands in: the run cannot be cut round it, so it is drawn as before, a sink in a worktop with nothing under it, its bowls with no sides`)
      return undefined
    }
    // One as high as its top, and as wide as a vanity unit, is one: it has a cupboard under it.
    if (kind === 'arch.washbasin' && !(e > 0) && (i.height ?? 0) >= 0.6 && i.width >= 0.55) Object.assign(props, { below: 'Doors', feet: true })
    if (kind === 'arch.washbasin' && typeof i.elevation === 'number' && typeof i.height === 'number') {
      // OpenCalque's washbasin has its counter's top at a fixed height,
      // whatever its z, which raises the whole basin: z lifts it to the top the
      // plan gives, and cannot lower it.
      const top = KINDS[kind].top
      const wanted = mm(e + i.height)
      if (wanted < top - 1) this.entry('changed', i.id, `a basin whose top is ${roundTo(e + i.height, 0.001)} m above the floor: drawn at OpenCalque's washbasin height, its top at ${top / 1000} m`)
      return wanted > top ? roundTo(wanted - top, 0.1) : undefined
    }
    if (kind === 'arch.chair.high') props.height = (i.height ?? 0.75) >= 0.7 ? 'Bar' : 'Counter'
    if (kind === 'arch.tallunit') {
      const sections = this.tallUnits.get(i.id)
      props.contents = sections.length ? 'Oven' : 'Doors'
      if (sections.length) props.sections = sections
    }
    if (kind === 'furn.table') props.seats = this.seats.get(i.id) ?? tableSeats(props.length)
    return z
  }

  // An item of a type no kind draws: a rectangle its size, and its name.
  box(i, parent, centre, w, d, rotation) {
    const r = angle(rotation)
    const corner = sub(centre, rotate({ x: w / 2, y: d / 2 }, r))
    const node = { ...this.base(i, 'items', parent, 'rect'), ...roundPoint(corner), width: w, height: d, ...(r ? { rotation: r } : {}) }
    this.add(node)
    this.textAt(i, 'items', parent, i.name ?? typeWords(i.type), Math.min(200, Math.max(60, d / 4)), centre, r)
    this.entry('changed', i.id, `${article(typeWords(i.type))}: OpenCalque has no object of this kind, so it is drawn as a plain rectangle with its name, on the plan only (nothing in 3D)`)
  }

  textAt(el, list, parent, text, size, centre, rotation) {
    const at = sub(centre, rotate(textCentreOffset(text, size), rotation))
    const node = { id: this.fresh(`${el.id}-text`), type: 'text', parent, layer: this.layerFor(el, list), ...roundPoint(at), text, size: roundTo(size, 0.1) }
    if (rotation) node.rotation = rotation
    this.add(node)
  }

  shape(s) {
    // a shape left out is only lost, with nothing said about its properties
    if (!['polygon', 'polyline', 'ellipse', 'curve'].includes(s.kind)) return this.entry('lost', s.id, `a shape of a kind this converter does not know ("${s.kind}"): left out`)
    const parent = this.parentOf(s)
    const node = { ...this.base(s, 'drawing', parent, 'polyline'), ...this.style(s) }
    if (s.kind === 'polygon') {
      Object.assign(node, { points: (s.outer ?? []).map(toOcPoint), closed: true })
      if (s.holes?.length) this.entry('changed', s.id, 'the holes in a filled shape are not converted: OpenCalque draws its outline only')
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
      this.entry('changed', s.id, 'a curve: drawn as a line of short straight segments')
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
    if (dim.of && (dim.of.edge ?? 'reference') !== 'reference' && !dim.derived) this.entry('changed', dim.id, "a dimension of one face of a wall: measured along the wall's line instead")
    const parent = dim.of ? this.walls.get(dim.of.element)?.node.parent ?? this.parentOf(dim) : this.parentOf(dim)
    // OFP's offset is positive to the left of from→to, OpenCalque's to the right.
    this.add({ ...this.base(dim, 'drawing', parent, 'dimension'), ...this.style(dim), a: toOcPoint(from), b: toOcPoint(to), offset: mm(-(dim.offset ?? 0)) })
  }

  label(l) {
    let position = l.position
    if (!position && l.attachment) position = l.derived?.position ?? this.attachedPosition(l.attachment)
    if (!Array.isArray(position)) return this.entry('lost', l.id, 'a label whose position cannot be found: left out')
    if (l.attachment) this.entry('changed', l.id, 'a label attached to an element: placed where it is now, but no longer attached, so it will not follow the element')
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
    if (c.symbol) this.entry('changed', c.id, `a compass drawn in the "${c.symbol}" style: drawn as OpenCalque's north arrow`)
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
    if (b.units) this.entry('changed', b.id, `a scale bar marked in ${b.units}: OpenCalque marks its scale bars in meters`)
    this.add(node)
  }
}

// The props that come from OFP values, never from what an earlier conversion kept.
const OPENING_DERIVED = new Set(['width', 'height', 'sillHeight', 'type', 'hinge', 'slide', 'flip', 'angle', 'panes', 'leaves', 'opened'])
const STAIR_DERIVED = new Set(['width', 'steps', 'tread', 'before', 'gap', 'turn', 'height'])

// A post or column, by its name: OFP has no type for one.
const isColumn = (i) => i.type === 'other' && i.height > 0 && /^(post|column|pillar)\b/i.test(i.name ?? '')

// A cabinet's doors, where its kind's usual number would make each over 0.9 m
// wide: one for about each 0.6 m. OFP does not say how a cabinet's front is divided.
function setDoors(kind, props) {
  const doors = KINDS[kind].params?.find((p) => p.key === 'doors')
  if (!doors || props.fronts === 'None') return props
  delete props.doors
  if (props.width / doors.default > 900) props.doors = Math.min(8, Math.round(props.width / 600))
  return props
}

// How an item type sharing its kind with others is drawn, where more is to be
// said than the kind's name.
const DRAWN_AS = {
  kitchenSink: "OpenCalque's base unit with a sink set in its worktop and doors under it",
  stovetop: "OpenCalque's base unit with a hob on its worktop",
  oven: "OpenCalque's base unit with an oven behind its front",
  dishwasher: "OpenCalque's base unit with a dishwasher behind its front",
  kitchenIsland: "OpenCalque's base unit, with a worktop of its own, as OpenCalque has no kitchen island",
  bed: "OpenCalque's double bed, at the plan's size",
  kingBed: "OpenCalque's double bed, at the plan's size",
  shower: "OpenCalque's shower tray, as OpenCalque has no shower enclosure",
  tvUnit: "OpenCalque's sideboard",
  cupboard: "OpenCalque's wardrobe",
}

// The same for a hob or a sink set in a worktop above the floor.
const SET_IN = {
  kitchenSink: "OpenCalque's base unit with a sink set in its worktop and nothing under it (the cabinet under it is drawn on its own)",
  stovetop: "OpenCalque's base unit with a hob on its worktop and nothing under it (the cabinet under it is drawn on its own)",
}

// Properties of an OFP door or window that OpenCalque cannot draw, as a person
// would name them.
const OPENING_PROPERTIES = {
  inset: 'its set-back in the wall (inset)',
  insetFace: 'which face its set-back is measured to',
  shape: 'its shape (an arch or other than a rectangle)',
  archRise: 'the rise of its arch',
  leafConstruction: 'how its leaves are made',
  finish: 'its finish',
  revealFinish: 'the finish of its reveals',
}

// An OFP operation as words: "verticalSliding" is "vertical sliding (sash)".
const OPERATION_WORDS = { verticalSliding: 'vertical sliding (sash)', topHung: 'top-hung', bottomHung: 'bottom-hung', sideHung: 'side-hung', tiltAndTurn: 'tilt-and-turn', doubleActing: 'double-acting' }
const operationWords = (op) => OPERATION_WORDS[op] ?? typeWords(op)

// A finish as words: "plaster (#f4f4f2)".
const finishWords = (f) => (f.material ? `${f.material}${f.color ? ` (${f.color})` : ''}` : `color ${f.color}`)

// "a, b and c".
const listWords = (words) => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)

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

// A table with its long side as its width: OpenCalque draws a table's chairs along
// its length, so one deeper than it is wide is the same table turned.
const lengthways = (i) => (ITEM_KINDS[i.type]?.kind === 'furn.table' && i.vendor !== 'opencalque' && !i.host && i.depth > i.width ? { ...i, width: i.depth, depth: i.width, rotation: ((i.rotation ?? 0) + 90) % 360 } : i)

// Seats for a table of this length (mm): about one to each 600 mm of each long
// side, as OpenCalque's own examples have, and no more than its 450 mm chairs fit.
export function tableSeats(length) {
  const perSide = Math.max(1, Math.min(Math.round(length / 600), Math.floor(length / 450)))
  return 2 * perSide
}

const roundPoint = ({ x, y }) => ({ x: roundTo(x, 0.1), y: roundTo(y, 0.1) })
// A kitchen cabinet this high or higher, in m, is OpenCalque's tall unit, from
// the floor to the top of the wall cabinets.
const TALL_UNIT = 1.2
// How high a kitchen unit's plinth is, in mm (OpenCalque's fronts.ts).
const PLINTH = 100
// How high, in m, a cabinet may be raised on a plinth and still be a base unit.
const PLINTH_RAISED = 0.2
// How far from a table's long side a chair at it may stand, and how wide
// OpenCalque's chairs are, in mm.
const CHAIR_REACH = 700
const CHAIR_WIDTH = 450
// How thick a landing drawn as a slab is, in mm: as OpenCalque's own "Slab"
// stair structure is by default (ext-architecture stair-structure.ts).
const LANDING_THICKNESS = 150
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

// How far out of square, in m, an outline may be and still be made of rectangles:
// one turned on the plan has its corners rounded when it is saved, to the
// millimetre or the centimetre. An outline that is exact is not touched.
const SQUARE = 0.015
const EXACT = 1e-6
// A piece no wider than this, in m, is what rounding leaves, not a worktop: what
// stands in an outline is fitted to it, and to the rest in it, this closely.
const SLIVER = 0.005

// The direction of an outline made of rectangles, as an angle from the x axis:
// its longest edge's, which rounding turns least, by quarter turns to the one
// nearest its first edge's.
function squareTo(ring) {
  const angleOf = ([p, q]) => Math.atan2(q[1] - p[1], q[0] - p[0])
  const lengthOf = ([p, q]) => Math.hypot(q[0] - p[0], q[1] - p[1])
  const edges = ring.map((p, i) => [p, ring[(i + 1) % ring.length]])
  const longest = edges.reduce((best, e) => (lengthOf(e) > lengthOf(best) + 1e-9 ? e : best))
  const [first, theta] = [angleOf(edges[0]), angleOf(longest)]
  return theta + (Math.round((first - theta) / (Math.PI / 2)) * Math.PI) / 2
}

// Numbers in groups no wider than `off`, lowest first: the middle of each.
function middles(values, off) {
  const groups = []
  for (const v of [...values].sort((a, b) => a - b)) {
    if (groups.length && v - groups.at(-1)[0] <= off) groups.at(-1).push(v)
    else groups.push([v])
  }
  return groups.map((g) => (g[0] + g.at(-1)) / 2)
}

// An outline and its holes, in the frame the outline is square to, with their
// edges made exactly so: along each axis, corners of the outline within `off` of
// each other take one value, then a hole's take the nearest of those within
// `offHole`, else one of their own. Null when an edge is still at an angle.
function squared([outer, ...holes], off, offHole) {
  const nearest = (v, among) => among.reduce((best, m) => (Math.abs(m - v) < Math.abs(best - v) ? m : best), Infinity)
  const snap = (k) => {
    const own = middles(outer.map((p) => p[k]), off)
    const others = holes.flat().map((p) => p[k]).filter((v) => Math.abs(nearest(v, own) - v) > offHole)
    return [own, [...own, ...middles(others, offHole)]]
  }
  const [xs, ys] = [snap(0), snap(1)]
  const out = [outer, ...holes].map((ring, i) => ring.map(([x, y]) => (i ? [nearest(x, xs[1]), nearest(y, ys[1])] : [nearest(x, xs[0]), nearest(y, ys[0])])))
  return out.every((ring) => ring.every((p, i) => { const q = ring[(i + 1) % ring.length]; return p[0] === q[0] || p[1] === q[1] })) ? out : null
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

// An outline made of rectangles, in OFP's frame, less holes: the fewest
// rectangles found by cutting it into strips along the way it is square to and
// joining those that line up. Null when an edge of the outline or a hole is not
// in line with the rest, or square to it, or the outline is not closed (fewer
// than four points); no boxes when the holes take it all. Each box is
// [x0, x1, y0, y1] in the frame turned by `theta`.
function boxesOf(outer, holes) {
  if (!Array.isArray(outer) || outer.length < 4 || holes.some((hole) => hole.length < 3)) return null
  const theta = squareTo(outer)
  const [c, s] = [Math.cos(theta), Math.sin(theta)]
  const turned = [outer, ...holes].map((ring) => ring.map(([x, y]) => [x * c + y * s, -x * s + y * c]))
  const rings = squared(turned, EXACT, SLIVER) ?? squared(turned, SQUARE, SQUARE)
  if (!rings) return null
  const lines = (k) => [...new Set(rings.flat().map((p) => p[k]))].sort((u, v) => u - v)
  const [xs, ys] = [lines(0), lines(1)]
  const filled = (i, j) => {
    const mid = [(xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2]
    return inRing(mid, rings[0]) && !rings.slice(1).some((hole) => inRing(mid, hole))
  }
  const done = []
  let open = new Map()
  for (let j = 0; j < ys.length - 1; j++) {
    const next = new Map()
    for (let i = 0; i < xs.length - 1; i++) {
      if (!filled(i, j)) continue
      let k = i
      while (k + 1 < xs.length - 1 && filled(k + 1, j)) k++
      const key = `${i}-${k + 1}`
      const rect = open.get(key) ?? { i0: i, i1: k + 1, j0: j }
      rect.j1 = j + 1
      next.set(key, rect)
      i = k
    }
    for (const [key, rect] of open) if (!next.has(key)) done.push(rect)
    open = next
  }
  done.push(...open.values())
  const boxes = done.map(({ i0, i1, j0, j1 }) => [xs[i0], xs[i1], ys[j0], ys[j1]]).filter(([x0, x1, y0, y1]) => x1 - x0 > SLIVER && y1 - y0 > SLIVER)
  return boxes.length || holes.length ? { theta, boxes } : null
}

const cornersOf = ([x0, x1, y0, y1], theta) => {
  const [c, s] = [Math.cos(theta), Math.sin(theta)]
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [x * c - y * s, x * s + y * c])
}

// The same rectangles as rings of four points.
export function rectanglesOf(outer, holes = []) {
  const made = boxesOf(outer, holes)
  return made && made.boxes.map((box) => cornersOf(box, made.theta).map((p) => p.map((v) => roundTo(v, 0.00001))))
}

// The same rectangles as `rectangleOf` gives one, all turned alike: a small one's
// own corners are too close together to say which way it lies.
function rectsOf(outer, holes = []) {
  const whole = holes.length ? null : rectangleOf(outer)
  if (whole) return [whole]
  const made = boxesOf(outer, holes)
  return made && made.boxes.map((box) => {
    // OpenCalque's y runs down the page, so its x lies along the box's second side.
    const [x0, x1, y0, y1] = box
    const [p, , , q] = cornersOf([x0, x1, y0, y0 + 1], made.theta).map(toOcPoint)
    return { at: roundPoint(p), w: roundTo((y1 - y0) * 1000, 0.1), d: roundTo((x1 - x0) * 1000, 0.1), rotation: directionOf(p, q) }
  })
}

// Whether a unit's ring lies over an outline: its centre, or well inside a corner.
const liesOver = (ring, centre, outer) => [centre, ...ring.map(([x, y]) => [centre[0] + (x - centre[0]) * 0.9, centre[1] + (y - centre[1]) * 0.9])].some((p) => inRing(p, outer))

// Whether a point is inside a ring (both [x, y]).
function inRing([x, y], ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[xi, yi], [xj, yj]] = [ring[i], ring[j]]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// The size of the squares a level is divided into to tell indoors from outdoors,
// in m, and how many there may be, in all and along a side; a larger level gets
// larger ones.
const INDOOR_CELL = 0.05
const INDOOR_CELLS = 4e6
const INDOOR_SIDE = 2e4

const isPoint = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])

// Whether a point is in a `room`, a space the walls and separators close that
// holds one of the rooms' points (so not a walled garden or a balcony), and
// whether it is in any `closed` space. Squares a wall stands in are barriers, and
// what can be reached from outside them all is outdoors.
function indoorsOf(walls, rooms) {
  const width = (v) => (Number.isFinite(v) ? v : 0)
  const quads = walls.map(({ start: [x, y], end: [u, v], ...w }) => {
    const [leftWidth, rightWidth] = [width(w.leftWidth), width(w.rightWidth)]
    const long = Math.hypot(u - x, v - y) || 1
    const [nx, ny] = [-(v - y) / long, (u - x) / long]
    return [[x + nx * leftWidth, y + ny * leftWidth], [u + nx * leftWidth, v + ny * leftWidth], [u - nx * rightWidth, v - ny * rightWidth], [x - nx * rightWidth, y - ny * rightWidth]]
  })
  if (!quads.length) return { cell: INDOOR_CELL, room: () => false, closed: () => false }
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const quad of quads) for (const [x, y] of quad) [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)]
  const cell = Math.max(INDOOR_CELL, Math.sqrt(((x1 - x0) * (y1 - y0)) / INDOOR_CELLS), (x1 - x0) / INDOOR_SIDE, (y1 - y0) / INDOOR_SIDE)
  const [nx, ny] = [Math.ceil((x1 - x0) / cell) + 4, Math.ceil((y1 - y0) / cell) + 4]
  const at = ([x, y]) => [Math.floor((x - x0) / cell) + 2, Math.floor((y - y0) / cell) + 2]
  const grid = new Uint8Array(nx * ny) // 1 a wall, 2 outdoors, 3 a space with a room in it
  for (const [a, b, c, d] of quads) {
    // Lines half a square apart, across the wall and along it, leave no gap.
    const [long, thick] = [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(d[0] - a[0], d[1] - a[1])]
    const [n, m] = [Math.ceil((2 * long) / cell), Math.ceil((2 * thick) / cell)]
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      const [s, t] = [n ? i / n : 0, m ? j / m : 0]
      const [p, q] = at([a[0] + (b[0] - a[0]) * s + (d[0] - a[0]) * t, a[1] + (b[1] - a[1]) * s + (d[1] - a[1]) * t])
      grid[q * nx + p] = 1
    }
  }
  const fill = (from, mark) => {
    if (grid[from]) return
    const stack = [from]
    grid[from] = mark
    while (stack.length) {
      const here = stack.pop()
      const p = here % nx
      for (const next of [p > 0 && here - 1, p < nx - 1 && here + 1, here >= nx && here - nx, here < nx * (ny - 1) && here + nx]) {
        if (next === false || grid[next]) continue
        grid[next] = mark
        stack.push(next)
      }
    }
  }
  const inGrid = ([p, q]) => p >= 0 && q >= 0 && p < nx && q < ny
  fill(0, 2)
  for (const room of rooms.map(at).filter(inGrid)) fill(room[1] * nx + room[0], 3)
  const markAt = (point) => {
    const [p, q] = at(point)
    return inGrid([p, q]) ? grid[q * nx + p] : 2
  }
  return { cell, room: (point) => markAt(point) === 3, closed: (point) => markAt(point) === 0 || markAt(point) === 3 }
}

// Segments [[x, y], [x, y]] as a graph, their ends joined where they meet to
// the millimetre.
function graphOf(segments) {
  const key = ([x, y]) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`
  const ends = new Map()
  const edges = segments.map(([p, q]) => [key(p), key(q)])
  segments.forEach(([p, q]) => {
    ends.set(key(p), p)
    ends.set(key(q), q)
  })
  return { ends, edges }
}

// Whether segments close a space: some of them, end to end, make a loop.
function hasLoop(segments) {
  const { edges } = graphOf(segments)
  const root = new Map()
  const find = (k) => {
    while (root.has(k) && root.get(k) !== k) k = root.get(k)
    return k
  }
  for (const [p, q] of edges) {
    if (p === q) continue
    const [rp, rq] = [find(p), find(q)]
    if (rp === rq) return true
    root.set(rp, rq)
    if (!root.has(rq)) root.set(rq, rq)
  }
  return false
}

// The rings made by segments joined end to end where each end meets exactly
// one other: the outline of a run of walls round a building.
function loopsOf(segments) {
  const { ends, edges } = graphOf(segments)
  const at = new Map()
  edges.forEach(([p, q], n) => {
    if (p === q) return
    at.set(p, [...(at.get(p) ?? []), n])
    at.set(q, [...(at.get(q) ?? []), n])
  })
  const used = new Set()
  const rings = []
  for (const [start, list] of at) {
    if (list.length !== 2 || list.some((n) => used.has(n))) continue
    const ring = [start]
    let here = start
    let edge = list[0]
    let closed = false
    while (!used.has(edge)) {
      used.add(edge)
      const [p, q] = edges[edge]
      here = p === here ? q : p
      if (here === start) {
        closed = true
        break
      }
      const next = at.get(here)
      if (next.length !== 2) break
      ring.push(here)
      edge = next[0] === edge ? next[1] : next[0]
    }
    if (closed && ring.length >= 3) rings.push(ring.map((k) => ends.get(k)))
  }
  return rings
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

// The ordered lists as a document of format 19: each group of siblings, and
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
