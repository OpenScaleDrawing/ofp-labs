// OFP 0.0.1 -> Gridsnap (file format version 30: the version 14 shape, with an
// item's `height` its full height; a file marked older has it raised on opening).

import { FULL_HEIGHT_VERSION, KIND_TYPE, TYPE_KIND, builtIn, kindFromName } from './kinds.mjs'
import { G, centroidBBox, inside, lineIntersect } from './geometry.mjs'
import { drawnFloor, roomOutline } from './room-outline.mjs'
import { footprint, stairToGridsnap } from './stairs.mjs'
import { fitKitchen } from './kitchen.mjs'
import { isRailing, railingsToGridsnap } from './railing.mjs'
import { cornerBox, shift } from './corner.mjs'
import { Report, words } from './report.mjs'

// Every list a version-14 floor carries, written empty when there is nothing for it.
export const FLOOR_LISTS = ['walls', 'doors', 'windows', 'dimensions', 'labels', 'areas', 'furniture', 'stairs',
  'terraces', 'roofs', 'ceilings', 'slabZones', 'slabs', 'floorOpenings', 'guardings', 'surfaces', 'fences', 'pools',
  'sketches', 'patterns', 'planningSpaces', 'planningEnvelopes', 'planningBoundaries']

// The OFP lists this converter writes. Every other non-empty list is reported.
const WRITTEN = ['levels', 'walls', 'openings', 'rooms', 'items', 'labels', 'dimensions', 'floorOpenings', 'stairs', 'worktops']

// The lists of OFP 0.0.1 it does not write, as a report names them.
const NAMED = {
  separators: 'separator (a line dividing two rooms)', shapes: 'drawn shape', compasses: 'compass rose', scaleBars: 'scale bar',
  views: 'saved view', images: 'image', areas: 'area outside the rooms, such as a garden or balcony,'
}

// Returns { out, report, entries }: the Gridsnap document, and what was lost or
// changed as lines of text and as entries (see report.mjs).
export function toGridsnap (ofp) {
  const report = new Report()
  report.called('level __default', null)
  const drawn = new Map() // each level's walls, drawn once for all its rooms
  let nextId = 1
  const ids = new Map(); const gid = s => { if (!ids.has(s)) ids.set(s, nextId++); return ids.get(s) }
  const given = ofp.levels?.length ? ofp.levels : [{ id: '__default', name: 'Ground floor', elevation: 0, height: 2.4 }]
  const first = given[0].id
  // Gridsnap stacks storeys lowest first, and ties them: a storey's level is the
  // one below's level + that one's wall height + its own slab (the floor
  // beneath it). So write them in order of elevation and make each pair add up,
  // keeping OFP's elevations.
  const levels = [...given].sort((a, b) => (a.elevation ?? 0) - (b.elevation ?? 0))
  const mm = levels.map(lv => Math.round((lv.elevation ?? 0) * 1000))
  const wallHeights = levels.map(lv => Math.round((lv.height ?? 2.4) * 1000))
  // The lowest storey's slab has nothing to fit; keep Gridsnap's own if it came from there.
  const slabs = levels.map((lv, i) => i === 0 ? (lv.extensions?.gridsnap?.slabThickness ?? 200) : 200)
  for (let i = 0; i + 1 < levels.length; i++) {
    const gap = mm[i + 1] - mm[i]
    slabs[i + 1] = gap - wallHeights[i]
    if (slabs[i + 1] <= 0) {
      slabs[i + 1] = 200
      if (gap > 200) {
        wallHeights[i] = gap - 200
        report.changed(`level ${levels[i].id}`, `its height of ${levels[i].height ?? 2.4} m leaves no room for a floor under ${levels[i + 1].id}; wall height written as ${wallHeights[i]} mm, with a 200 mm floor above`)
      } else report.changed(`level ${levels[i].id}`, `only ${gap} mm below ${levels[i + 1].id}; Gridsnap cannot stack them as they are`)
    }
  }
  const floors = levels.map((lv, i) => {
    if (lv.offset) report.changed(`level ${lv.id}`, `its side-by-side layout is dropped: Gridsnap stacks levels in place`)
    const floor = { name: lv.name ?? lv.id, level: mm[i], defaultWallHeight: wallHeights[i], slabThickness: slabs[i] }
    for (const k of FLOOR_LISTS) floor[k] = []
    // Stairs Gridsnap made that OFP could not hold (a spiral) come back as they were.
    for (const st of lv.extensions?.gridsnap?.stairs ?? []) {
      floor.stairs.push({ ...st, id: gid(`${lv.id}/stair/${st.id}`) })
      report.called(`stair ${st.id}`, lv.id)
      report.info(`stair ${st.id}`, `restored from the file's Gridsnap data`)
    }
    floor.underlay = null
    return floor
  })
  const fl = id => floors[Math.max(0, levels.findIndex(l => l.id === (id ?? first)))]

  // Gridsnap walls are centrelines. Shift each OFP reference line by
  // (left - right)/2 towards its left, then re-meet connected ends.
  const cl = new Map()
  for (const w of ofp.walls ?? []) {
    const dx = w.end[0] - w.start[0], dy = w.end[1] - w.start[1], L = Math.hypot(dx, dy)
    // A wall of no length has no direction; Gridsnap has nothing to draw for it.
    if (L < 1e-9) { report.lost(`wall ${w.id}`, `no length, left out`); continue }
    const nl = [-dy / L, dx / L] // OFP left normal (y up)
    const s = (w.leftWidth - w.rightWidth) / 2
    cl.set(w.id, { w, a: [w.start[0] + nl[0] * s, w.start[1] + nl[1] * s], b: [w.end[0] + nl[0] * s, w.end[1] + nl[1] * s], d: [dx / L, dy / L], L })
  }
  for (const c of cl.values()) {
    for (const k of c.w.connections ?? []) {
      const o = cl.get(k.to); if (!o) continue
      const p = lineIntersect(c.a, c.d, o.a, o.d); if (!p) continue
      if (k.toEnd) {
        // A corner: both ends move to the meeting point of the centrelines; where
        // a railing meets a wall, which Gridsnap does not join, only the railing's.
        const [cr, or] = [c.w, o.w].map(w => isRailing(w, ofp.openings ?? []))
        if (cr || !or) c[k.at === 'start' ? 'a' : 'b'] = p
        if (or || !cr) o[k.toEnd === 'start' ? 'a' : 'b'] = [...p]
      } else {
        // A T: stop at the other wall's near face, as Gridsnap draws it.
        const half = (o.w.leftWidth + o.w.rightWidth) / 2
        const end = k.at === 'start' ? c.a : c.b, other = k.at === 'start' ? c.b : c.a
        const nl = [-o.d[1], o.d[0]]; const side = Math.sign((other[0] - p[0]) * nl[0] + (other[1] - p[1]) * nl[1]) || 1
        const q = lineIntersect(c.a, c.d, [o.a[0] + nl[0] * half * side, o.a[1] + nl[1] * half * side], o.d)
        if (q) { end[0] = q[0]; end[1] = q[1] }
      }
    }
  }
  const railings = new Map()
  for (const c of cl.values()) {
    const a = G(c.a), b = G(c.b)
    if (isRailing(c.w, ofp.openings ?? [])) {
      const at = fl(c.w.level)
      if (!railings.has(at)) railings.set(at, [])
      railings.get(at).push({ w: { ...c.w, height: c.w.height ?? at.defaultWallHeight / 1000 }, a, b })
      continue
    }
    const wall = { id: gid(c.w.id), type: 'wall', x1: a.x, y1: a.y, x2: b.x, y2: b.y, thickness: Math.round((c.w.leftWidth + c.w.rightWidth) * 1000) }
    if (c.w.height) wall.height = Math.round(c.w.height * 1000)
    if (c.w.construction === 'open') report.changed(`wall ${c.w.id}`, `written as a solid wall: a door or gate stands in it, which a Gridsnap railing cannot hold`)
    fl(c.w.level).walls.push(wall)
  }
  for (const [floor, pieces] of railings) {
    for (const r of railingsToGridsnap(pieces)) {
      const { id, points, ...rest } = r
      floor.guardings.push({ id: gid(id), type: 'guard', points, ...rest })
    }
    report.each('changed', pieces.map(p => p.w.id), 'railing written in Gridsnap\'s own pattern, its color lost')
  }
  for (const o of ofp.openings ?? []) {
    const c = cl.get(o.wall); if (!c) { report.lost(`opening ${o.id}`, `left out: its wall is not in the file, or has no length`); continue }
    const pos = (o.anchor === 'end' ? c.L - o.position : o.position)
    const centre = [c.w.start[0] + c.d[0] * pos, c.w.start[1] + c.d[1] * pos]
    const Lc = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1])
    let t = ((centre[0] - c.a[0]) * c.d[0] + (centre[1] - c.a[1]) * c.d[1]) / Lc
    // Meeting a corner can shorten a wall past an opening's centre; keep it on the wall.
    if (t < 0 || t > 1) { report.changed(`opening ${o.id}`, `its center was beyond its wall's end; moved onto the wall`); t = Math.min(1, Math.max(0, t)) }
    const f = fl(c.w.level)
    if (o.kind === 'window') {
      const sill = o.sillHeight ?? 0.9, h = o.height ?? 1.2
      const v = { id: gid(o.id), type: 'window', wallId: gid(o.wall), t: Math.round(t * 1e6) / 1e6, width: Math.round(o.width * 1000), sillHeight: Math.round(sill * 1000), headHeight: Math.round((sill + h) * 1000) }
      const op = o.operation ?? 'fixed'
      // null records a key Gridsnap had left out, so it is left out again.
      const had = o.extensions?.gridsnap ?? {}
      if (op === 'sliding') v.variant = 'sliding'; else if (op === 'fixed') { if (had.variant !== null) v.variant = 'fixed' }
      else if (op !== 'sideHung') report.changed(`opening ${o.id}`, `its way of opening (${words(op)}) written as casement`)
      const leaves = o.leaves ?? 1
      if (leaves === 2) { if (had.division !== null) v.division = 'v2' }
      else if (leaves === 3) v.division = 'v3'
      else if (leaves === 1 && o.leaves === undefined && had.division) v.division = had.division
      // One pane: said where Gridsnap would show two of its own accord.
      else if (leaves === 1 && v.width > 1500) v.division = 'single'
      else if (leaves > 3) { v.division = 'auto'; report.changed(`opening ${o.id}`, `its ${leaves} panes written as Gridsnap's automatic division`) }
      f.windows.push(v)
    } else {
      const v = {
        id: gid(o.id), type: 'door', wallId: gid(o.wall), t: Math.round(t * 1e6) / 1e6, width: Math.round(o.width * 1000),
        swing: (o.swingSide ?? 'left') === 'right' ? 1 : -1, hinge: (o.hingeEnd ?? 'start') === 'end' ? -1 : 1
      }
      const op = o.operation ?? 'swing', n = o.leaves ?? 1
      v.variant = o.kind === 'doorway' ? 'opening' : op === 'swing' ? (n >= 2 ? 'double' : 'single') : op === 'doubleActing' ? 'double-acting'
        : op === 'pocket' ? (n >= 2 ? 'pocket-double' : 'pocket') : (op === 'sliding' || op === 'slidingFace') ? (n >= 2 ? 'sliding-double' : 'sliding')
          : op === 'folding' ? 'bifold' : (op === 'verticalSliding' || op === 'rollUp') ? 'garage' : 'single'
      // Gridsnap's single sliding door runs across a face; its double slides within the opening.
      if (o.kind !== 'doorway' && op === 'sliding' && n < 2) report.changed(`opening ${o.id}`, `one leaf sliding within the opening, written as a door sliding across the wall's face`)
      if (o.kind !== 'doorway' && op === 'slidingFace' && n >= 2) report.changed(`opening ${o.id}`, `${n} leaves sliding across the wall's face, written as sliding within the opening`)
      if (o.kind === 'gate') report.changed(`opening ${o.id}`, `gate written as a door`)
      if ((o.height ?? 2.0) !== 2.1) v.height = Math.round((o.height ?? 2.0) * 1000)
      if (o.glazed) v.glazed = true
      if (o.sillHeight) report.changed(`opening ${o.id}`, `its sill height of ${o.sillHeight} m is lost`)
      f.doors.push(v)
    }
    if (o.anchor === 'end') report.info(`opening ${o.id}`, `measured from its wall's end in the plan; written from the start, in the same place`)
  }
  for (const r of ofp.rooms ?? []) {
    const ext = r.extensions?.gridsnap ?? {}
    const fromGridsnap = 'auto' in ext
    const poly = r.derived?.polygon?.outer
    // A room that began as OFP: find its outline from the walls, also to learn
    // whether walls alone bound it.
    if (fromGridsnap && !poly && !ext.points) { report.lost(`room ${r.id}`, `not converted (no outline)`); continue }
    const found = fromGridsnap ? null : roomOutline(ofp, r, drawn)
    if (!poly && !ext.points && found.open) {
      const p = G(r.point)
      if (r.name) fl(r.level).labels.push({ id: gid(r.id), type: 'label', text: r.name, x: p.x, y: p.y, fontSize: 100 })
      const why = found.tooLarge ? 'its level is too far across to find its outline' : found.inWall ? 'its point lies in a wall' : 'its walls do not enclose its point'
      report[r.name ? 'changed' : 'lost'](`room ${r.id}`, `left out: ${why}${r.name ? '; its name written as a label' : ''}`)
      continue
    }
    if (!poly && !ext.points) {
      report[found.holes ? 'changed' : 'info'](`room ${r.id}`, `outline found from the walls${found.holes ? `; ${found.holes} hole(s) inside it lost` : ''}`)
    }
    // Gridsnap's own outline, when cleaning changed it on the way in.
    const pts = ext.points ?? (poly ?? found.polygon).map(G)
    const c = centroidBBox(pts), lp = G(r.point)
    const area = { id: gid(r.id), type: 'area', points: pts, name: r.name ?? '' }
    if (fromGridsnap) {
      // Keep Gridsnap's auto, or its absence (null).
      if (ext.auto !== null) area.auto = ext.auto
    } else if (!found.open && !found.bySeparator && !found.byRailing && found.ownWalls) {
      // auto marks an outline Gridsnap derives from walls; a room that a
      // separator bounds is not one Gridsnap could derive, so it stays without.
      area.auto = true
    } else {
      report.info(`room ${r.id}`, `not bounded by ${found.bySeparator || found.byRailing || found.open ? 'walls' : 'its own level\'s walls'} alone, so its outline will not follow the walls if they are moved in Gridsnap`)
    }
    // An absent labelOffset means Gridsnap places the label itself (not at the
    // bbox centre), so keep it absent on a round trip.
    // A Gridsnap offset is restored as it was, even where the OFP point had to move.
    if (ext.labelOffset && typeof ext.labelOffset === 'object') area.labelOffset = ext.labelOffset
    else if (ext.labelOffset !== null) area.labelOffset = { x: lp.x - c.x, y: lp.y - c.y }
    fl(r.level).areas.push(area)
  }
  // A plan that came from Gridsnap has its floors as Gridsnap made them.
  if (!(ofp.rooms ?? []).some(r => r.extensions?.gridsnap)) for (const lv of levels) {
    const floor = drawnFloor(ofp, ofp.levels?.length ? lv.id : undefined, drawn)
    if (!floor) continue
    const slabs = fl(lv.id).slabs
    floor.polygons.forEach((p, i) => slabs.push({ id: gid(`${lv.id}/floor/${i}`), type: 'slab', boundary: { kind: 'polygon', points: p.map(G) } }))
    if (slabs.length && floor.walls) slabs.push({ id: gid(`${lv.id}/floor/walls`), type: 'slab', boundary: { kind: 'walls', ref: 'centre' } })
    if (slabs.length) report.info(`level ${lv.id}`, `its own walls do not enclose all its rooms and areas, so its floor is drawn (${floor.polygons.length} slab(s))`)
    if (floor.bare.length) report.info(`level ${lv.id}`, `no walls enclose ${floor.bare.join(', ')}; Gridsnap may show no floor there`)
  }
  // Kitchen units hung on a wall are placed first, so that they are fitted like any.
  const items = (ofp.items ?? []).map(it => {
    if (!it.host || it.position || !it.derived?.position || !/^(kitchen|stovetop|dishwasher|oven|rangeCooker)/.test(it.type)) return it
    report.changed(`item ${it.id}`, `no longer attached to its wall; written in the same place`)
    const { host, ...rest } = it
    return { ...rest, position: it.derived.position, rotation: it.derived.rotation ?? 0, level: cl.get(host.wall)?.w.level }
  })
  for (const it of fitKitchen(items, ofp.worktops ?? [], first, report)) {
    const pos = it.position ?? it.derived?.position
    if (!pos) { report.lost(`item ${it.id}`, `left out: attached to a wall, with no position of its own`); continue }
    if (!it.position) report.changed(`item ${it.id}`, `no longer attached to its wall; written in the same place`)
    const p = G(pos)
    let kind
    if (it.vendor === 'gridsnap') kind = it.catalogId
    else if (it.gs?.kind) kind = it.gs.kind
    else if (TYPE_KIND[it.type]) {
      kind = TYPE_KIND[it.type]
      if (KIND_TYPE[kind] !== it.type) report.changed(`item ${it.id}`, `${words(it.type)} written as a Gridsnap ${words(kind)}, the nearest it has`)
    } else {
      kind = kindFromName(it.name)
      if (!kind) { report.lost(`item ${it.id}`, `${words(it.type)}${it.name ? ` "${it.name}"` : ''} left out: Gridsnap has nothing like it`); continue }
      report.changed(`item ${it.id}`, `${words(it.type)} "${it.name}" written as a Gridsnap ${words(kind)}, from its name`)
    }
    // A hosted item's stated rotation is ignored: the wall gives it one (derived.rotation).
    const deg = it.host ? (it.derived?.rotation ?? it.rotation ?? 0) : (it.rotation ?? 0)
    const rot = ((deg - 180) * Math.PI) / 180
    const v = { id: gid(it.id), type: 'furniture', kind, x: p.x, y: p.y, width: Math.round(it.width * 1000), depth: Math.round(it.depth * 1000), rotation: Math.round(rot * 1e9) / 1e9 }
    // Gridsnap's elevation is on top of the height its kind is mounted at.
    const own = builtIn(kind, { ...it.extensions?.gridsnap, ...it.gs })
    const elevation = Math.round((it.elevation ?? 0) * 1000) - own.base, height = it.height ? Math.round(it.height * 1000) + (it.vendor === 'gridsnap' ? it.extensions?.gridsnap?.slab ?? 0 : 0) : 0
    if (elevation) v.elevation = elevation
    if (height && !(it.vendor === 'gridsnap' && height === own.height)) v.height = height
    if (kind === 'tv' && it.type === 'tv') v.tv = { mount: 'wall' }
    // A corner unit written to OFP in parts is one again; its other parts are in it.
    const was = it.vendor === 'gridsnap' ? it.extensions?.gridsnap : undefined
    if (was?.partOf && ofp.items.some(o => o.id === was.partOf && o.extensions?.gridsnap?.box)) continue
    if (was?.box && was.cabinet?.corner) {
      const b = cornerBox(v, was.cabinet.corner, was.box)
      Object.assign(v, { x: Math.round(b.x), y: Math.round(b.y), width: b.width, depth: b.depth, cabinet: was.cabinet })
    }
    if (was?.box && was.box.dx !== undefined) {
      const b = shift(v, [was.box.dx, was.box.dy], v.rotation)
      Object.assign(v, { x: Math.round(b.x), y: Math.round(b.y), width: was.box.width, depth: was.box.depth })
    }
    // The forms Gridsnap gave its own unit, which OFP has no words for.
    for (const k of ['island', 'stove', 'hood', 'fridge', 'sink', 'bowlMaterial', 'corner', 'showerGlass', 'wardrobe']) if (was?.[k] !== undefined) v[k] = was[k]
    if (it.gs) { const { kind: _, ...more } = it.gs; Object.assign(v, more) }
    if (it.mirror) report.changed(`item ${it.id}`, `mirroring lost`)
    // An item hung on a wall is on that wall's level.
    fl(it.host ? cl.get(it.host.wall)?.w.level : it.level).furniture.push(v)
  }
  for (const l of ofp.labels ?? []) {
    const pos = l.position ?? l.derived?.position
    if (!pos) { report.lost(`label ${l.id}`, `left out: attached to an element, with no position of its own`); continue }
    const p = G(pos); fl(l.level).labels.push({ id: gid(l.id), type: 'label', text: l.text, x: p.x, y: p.y, fontSize: Math.round(l.size * 1000) })
  }
  for (const d of ofp.dimensions ?? []) {
    const from = d.from ?? d.derived?.from, to = d.to ?? d.derived?.to
    if (!from || !to) { report.lost(`dimension ${d.id}`, `left out: it does not say where its ends are`); continue }
    const a = G(from), b = G(to)
    const v = { id: gid(d.id), type: 'dimension', x1: a.x, y1: a.y, x2: b.x, y2: b.y, offset: Math.round(-(d.offset ?? 0) * 1000), orientation: d.extensions?.gridsnap?.orientation ?? 'aligned' }
    if (d.of) report.changed(`dimension ${d.id}`, `no longer attached to ${d.of.element}; written in the same place`)
    fl(d.level).dimensions.push(v)
  }
  for (const o of ofp.floorOpenings ?? []) {
    if (o.extensions?.gridsnap?.well) continue // the one Gridsnap cuts by itself
    const ring = o.polygon?.outer
    if (!ring) { report.lost(`floor opening ${o.id}`, `left out: no outline`); continue }
    if (o.polygon.holes?.length) report.changed(`floor opening ${o.id}`, `holes in it lost`)
    const v = { id: gid(o.id), type: 'floorOpening', points: ring.map(G) }
    // An opening Gridsnap links to a stair takes the shape of the stair's whole
    // footprint, so only one that came from Gridsnap so is linked again; the
    // plan's own keeps its shape, and its stair cuts nothing (below).
    if (o.stair) {
      const s = (ofp.stairs ?? []).find(x => x.id === o.stair)
      if (o.extensions?.gridsnap?.follows && s && !stairToGridsnap(s).why) {
        v.stair = { id: gid(s.id), floorIdx: levels.findIndex(l => l.id === (typeof s.from === 'string' ? s.from : first)) }
      } else report.info(`floor opening ${o.id}`, `written with its own shape, not linked to stair ${o.stair}`)
    }
    fl(o.level).floorOpenings.push(v)
  }
  for (const s of ofp.stairs ?? []) {
    const r = stairToGridsnap(s)
    if (r.why) { report.lost(`stair ${s.id}`, `not converted (${r.why})`); continue }
    if (r.spiral) report.changed(`stair ${s.id}`, `quarter-turn winders written as a Gridsnap spiral`)
    if (r.topStep) report.changed(`stair ${s.id}`, `its top step, level with the floor above, is written as part of the flight`)
    const from = typeof s.from === 'string' ? s.from : undefined
    const i = levels.findIndex(l => l.id === (from ?? first))
    // Gridsnap's unset top means the next storey up.
    if (s.to && s.to !== levels[i + 1]?.id) {
      const target = levels.find(l => l.id === s.to)
      if (target) { r.stair.to = { kind: 'storey', level: Math.round((target.elevation ?? 0) * 1000) }; report.changed(`stair ${s.id}`, `rises past the next level; written to the level at ${r.stair.to.level} mm, which we have not checked in Gridsnap`) }
    } else if (!s.to && s.rise) report.changed(`stair ${s.id}`, `its rise of ${s.rise} m is lost: Gridsnap takes it from the levels`)
    if (s.baseHeight) report.changed(`stair ${s.id}`, `its base height of ${s.baseHeight} m is lost`)
    for (const k of ['finish', 'treadFinish']) if (s[k]) report.changed(`stair ${s.id}`, k === 'finish' ? 'its finish is lost' : 'the finish of its treads is lost')
    // Gridsnap cuts a stair's whole footprint out of the floor above by itself.
    // Where the plan has its own opening there, that one stands alone.
    const storeyOf = o => levels.findIndex(l => l.id === (o.level ?? first)), arrives = Math.max(i + 1, levels.findIndex(l => l.id === s.to))
    const own = (ofp.floorOpenings ?? []).filter(o => o.polygon?.outer && !o.extensions?.gridsnap?.follows && !o.extensions?.gridsnap?.well && storeyOf(o) > i && storeyOf(o) <= arrives &&
      (o.stair === s.id || footprint(s)?.some(q => inside({ x: (q[0][0] + q[2][0]) / 2, y: (q[0][1] + q[2][1]) / 2 }, o.polygon.outer.map(([x, y]) => ({ x, y }))))))
    if (own.length) r.stair.opening = 'none'
    else if (levels[i + 1] && !(ofp.floorOpenings ?? []).some(o => o.stair === s.id)) report.changed(`stair ${s.id}`, `no floor opening over it in the plan; Gridsnap cuts one of its whole footprint`)
    if (s.extensions?.gridsnap?.opening) r.stair.opening = s.extensions.gridsnap.opening
    fl(from).stairs.push({ id: gid(s.id), ...r.stair })
  }
  restoreLists(ofp, levels, floors, gid, report)
  reportUnrestored(ofp, report)
  for (const [k, v] of Object.entries(ofp)) {
    if (Array.isArray(v) && v.length && !WRITTEN.includes(k)) report.each('lost', v.map((e, i) => e?.id ?? `${k}-${i + 1}`), `${NAMED[k] ?? k} left out`)
  }
  return { out: { version: FULL_HEIGHT_VERSION, floorModel: 'legacy', projectName: ofp.metadata?.name ?? 'Untitled', groundLevel: -200, floors, elevationDims: [] }, report: report.lines, entries: report.entries }
}

// What Gridsnap alone draws on a storey, written back as it was: OFP kept it in the
// level's extension. Finishes are left off, since they name materials in a library
// this converter does not write; and an entry that names another element is not
// written, since ids are new here.
const LISTS = ['slabs', 'roofs', 'terraces', 'ceilings']
const FINISHES = new Set(['appearance', 'finish', 'finishes', 'assembly', 'layer'])
const bare = v => Array.isArray(v) ? v.map(bare) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !FINISHES.has(k)).map(([k, x]) => [k, bare(x)])) : v
const namesOthers = v => /"(\w*Ids?|hosts?|follows)":/.test(JSON.stringify(v))

function restoreLists (ofp, levels, floors, gid, report) {
  if (!(ofp.extensions?.gridsnap?.version >= 7)) return // before that they were measured otherwise
  levels.forEach((lv, i) => {
    for (const k of LISTS) for (const e of lv.extensions?.gridsnap?.[k] ?? []) {
      const { id, ...rest } = bare(e)
      if (namesOthers(rest)) { report.changed(`level ${lv.id}`, `${k} ${id} from Gridsnap not written back: it follows another element`); continue }
      floors[i][k].push({ id: gid(`${lv.id}/${k}/${id}`), ...rest })
    }
  })
}

// Extension keys read back somewhere above, or that say how the element was made.
const READ_BACK = new Set([...LISTS, 'stairs', 'slabThickness', 'version', 'floorModel', 'groundLevel', 'settings', 'auto', 'labelOffset', 'points', 'orientation', 'anchor1', 'anchor2', 'variant', 'division', 'swing', 'hinge',
  'guard', 'box', 'partOf', 'slab', 'of', 'cabinet', 'island', 'stove', 'hood', 'fridge', 'sink', 'bowlMaterial', 'corner', 'showerGlass', 'wardrobe', 'tv', 'follows', 'well', 'opening', 'length', 'layout'])

function reportUnrestored (ofp, report) {
  const lost = new Map()
  const see = e => { for (const [k, v] of Object.entries(e?.extensions?.gridsnap ?? {})) if (!READ_BACK.has(k) && v !== null && v !== false && !(Array.isArray(v) && !v.length)) lost.set(k, (lost.get(k) ?? 0) + 1) }
  see(ofp)
  for (const v of Object.values(ofp)) if (Array.isArray(v)) v.forEach(see)
  if (lost.size) report.changed(null, `kept from Gridsnap in the OFP file, but not written back: ${[...lost].sort().map(([k, n]) => `${k} (${n})`).join(', ')}`)
}
