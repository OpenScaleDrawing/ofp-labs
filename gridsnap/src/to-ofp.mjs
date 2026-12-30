// Gridsnap -> OFP 0.0.1.

import { FULL_HEIGHT_VERSION, KIND_TYPE, LEGS, builtIn } from './kinds.mjs'
import { r3, r4, P, centroidBBox, cleanRing, inside, interiorPoint, shoelace } from './geometry.mjs'
import { unconsumed } from './fields.mjs'
import { stairToOfp, wellOf } from './stairs.mjs'
import { cornerParts, shift } from './corner.mjs'
import { railingToOfp } from './railing.mjs'
import { islandUnits, slabOf, worktopRuns } from './worktop.mjs'
import { Report, appOnlyEntries } from './report.mjs'

export const GENERATOR = 'ofp-labs gridsnap POC'

const DOOR_OP = {
  single: ['swing', 1], double: ['swing', 2], 'double-acting': ['doubleActing', 1], sliding: ['slidingFace', 1],
  'sliding-double': ['sliding', 2], pocket: ['pocket', 1], 'pocket-double': ['pocket', 2], bifold: ['folding', 1], garage: ['verticalSliding', 1]
}
// A side-hung pane wider than this is not made: a window Gridsnap shows with one,
// and stores no way of opening for, is read as fixed.
const WIDEST_HUNG_PANE = 1200
// So is one that starts at the floor, or within this of it: one that opened there
// would be a door, and Gridsnap has doors.
const AT_FLOOR = 100
const WIN_OP = { casement: 'sideHung', sliding: 'sliding', fixed: 'fixed' }

// Where an opening's centre lies along its wall, in mm from the start. On a
// straight wall t is a fraction of the length. On a curved wall it is a
// fraction of the arc's sweep; the wall is written straight, so the centre goes
// where that arc point projects onto the straight wall.
function along (w, t) {
  const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1)
  if (!w.bulge) return t * L
  const sweep = 4 * Math.atan(Math.abs(w.bulge))
  const R = L / (2 * Math.sin(sweep / 2))
  return L / 2 + R * Math.sin(-sweep / 2 + t * sweep)
}

// Returns { out, report, entries }: the OFP document, and what was lost or changed
// as lines of text and as entries (see report.mjs).
export function toOfp (gs, { ringIssues } = {}) {
  const report = new Report()
  report.called('file', null)
  if (!(gs.version >= 14)) report.info(null, `an old Gridsnap file (version ${gs.version}), read as version 14; doors may be hung on the wrong side`)
  const out = {
    openfloorplan: '0.0.1',
    metadata: { name: gs.projectName || 'Untitled', generator: { tool: GENERATOR } },
    levels: [], walls: [], openings: [], rooms: [], areas: [], stairs: [], floorOpenings: [], items: [], worktops: [], labels: [], dimensions: [],
    extensions: { gridsnap: { version: gs.version, floorModel: gs.floorModel, groundLevel: gs.groundLevel, settings: gs.settings, ...unconsumed('file', gs, 'file', report) } }
  }
  const levelId = (f, fi) => `level-${f.id ?? fi}`
  // Storeys by height, to find the one a stair rises to.
  const byLevel = gs.floors.map((f, fi) => ({ f, id: levelId(f, fi) })).sort((a, b) => (a.f.level ?? 0) - (b.f.level ?? 0))
  const converted = new Set()
  gs.floors.forEach((f, fi) => {
    const lid = levelId(f, fi)
    report.called(`floor ${fi}`, lid)
    out.levels.push({
      id: lid, name: f.name, elevation: r4(f.level / 1000), height: r4(f.defaultWallHeight / 1000),
      extensions: { gridsnap: { slabThickness: f.slabThickness, ...unconsumed('floor', f, `floor ${fi}`, report) } }
    })
    const walls = new Map(f.walls.map(w => [w.id, w]))
    // Where each wall can be met: its box, with room for half its thickness.
    const boxes = f.walls.map(v => { const m = v.thickness / 2 + 5; return [Math.min(v.x1, v.x2) - m, Math.max(v.x1, v.x2) + m, Math.min(v.y1, v.y2) - m, Math.max(v.y1, v.y2) + m] })
    for (const w of f.walls) {
      if (w.bulge) {
        // bulge = tan(sweep / 4), as in DXF. A negative bulge bows to the left of
        // start -> end as seen on screen, which is OFP's left too (the y flip keeps the picture).
        const sagitta = Math.abs(w.bulge) * Math.hypot(w.x2 - w.x1, w.y2 - w.y1) / 2000
        report.changed(`wall ${w.id}`, `curved, bowing ${r3(sagitta)} m to its ${w.bulge < 0 ? 'left' : 'right'}; written straight`)
      }
      const wext = unconsumed('wall', w, `wall ${w.id}`, report)
      const o = { id: String(w.id), level: lid, start: P(w.x1, w.y1), end: P(w.x2, w.y2), leftWidth: r4(w.thickness / 2000), rightWidth: r4(w.thickness / 2000) }
      if (w.height) o.height = r4(w.height / 1000)
      const conns = []
      for (const [at, x, y] of [['start', w.x1, w.y1], ['end', w.x2, w.y2]]) {
        for (let vi = 0; vi < boxes.length; vi++) {
          const b = boxes[vi], v = f.walls[vi]
          if (x < b[0] || x > b[1] || y < b[2] || y > b[3] || v === w) continue
          // A corner is stated once, on the wall that comes first.
          const corner = v.x1 === x && v.y1 === y ? 'start' : v.x2 === x && v.y2 === y ? 'end' : null
          if (corner) { if (f.walls.indexOf(w) < vi) conns.push({ at, to: String(v.id), toEnd: corner }) }
          else {
            // A T-junction: Gridsnap stops the wall at the other wall's face, so
            // the end lies inside the other wall's body rather than on its line.
            const L = Math.hypot(v.x2 - v.x1, v.y2 - v.y1), ux = (v.x2 - v.x1) / L, uy = (v.y2 - v.y1) / L
            const s = (x - v.x1) * ux + (y - v.y1) * uy, n = -(x - v.x1) * uy + (y - v.y1) * ux
            if (s > 0 && s < L && Math.abs(n) <= v.thickness / 2 + 5) conns.push({ at, to: String(v.id) })
          }
        }
      }
      if (conns.length) o.connections = conns
      // A glazed (curtain) wall: its glazing detail stays in the extension.
      if (w.glazing) o.material = { material: 'glass' }
      if (Object.keys(wext).length) o.extensions = { gridsnap: wext }
      out.walls.push(o)
    }
    for (const g of f.guardings ?? []) {
      const pieces = railingToOfp(g, unconsumed('guard', g, `railing ${g.id}`, report), { P, r4 })
      // A railing or stair kept for Gridsnap is kept on its level.
      if (!pieces?.length) report.called(`railing ${g.id}`, lid)
      if (pieces && !pieces.length) report.changed(`railing ${g.id}`, 'left out: it has no length')
      else if (pieces) out.walls.push(...pieces.map(w => ({ ...w, level: lid })))
      else {
        (out.levels.at(-1).extensions.gridsnap.guardings ??= []).push(g)
        report.appOnly(`railing ${g.id}`, `follows the edge of a floor or stair, with no line of its own; kept for Gridsnap only`)
      }
    }
    for (const d of f.doors) {
      const w = walls.get(d.wallId)
      if (!w) { report.lost(`door ${d.id}`, 'left out: its wall is not in the file'); continue }
      const o = { id: String(d.id), wall: String(d.wallId), position: r4(along(w, d.t) / 1000), width: r4(d.width / 1000) }
      if (d.variant === 'opening') {
        o.kind = 'doorway'; o.height = r4((d.height ?? 2100) / 1000)
      } else {
        o.kind = 'door'
        if (d.variant !== undefined && !DOOR_OP[d.variant]) report.changed(`door ${d.id}`, `of a kind this converter does not know (${d.variant}); written as a single swing door`)
        const [op, leaves] = DOOR_OP[d.variant] ?? ['swing', 1]
        o.operation = op; if (leaves > 1) o.leaves = leaves
        // Always written: Gridsnap's default height is 2.1 m, OFP's is 2.0 m.
        o.height = r4((d.height ?? 2100) / 1000)
        o.hingeEnd = d.hinge === -1 ? 'end' : 'start'
        // +1 opens towards Gridsnap's `pos` side, which is OFP's right.
        // A pocket door slides into the wall: Gridsnap has no side for it, so none is written.
        if (op !== 'pocket') o.swingSide = d.swing === -1 ? 'left' : 'right'
        if (d.glazed) o.glazed = true
      }
      o.extensions = { gridsnap: { variant: d.variant, swing: d.swing, hinge: d.hinge, ...unconsumed('door', d, `door ${d.id}`, report) } }
      out.openings.push(o)
    }
    for (const d of f.windows) {
      const w = walls.get(d.wallId)
      if (!w) { report.lost(`window ${d.id}`, 'left out: its wall is not in the file'); continue }
      const sill = d.sillHeight ?? 900, head = d.headHeight ?? 2100
      const o = {
        id: String(d.id), wall: String(d.wallId), kind: 'window', position: r4(along(w, d.t) / 1000), width: r4(d.width / 1000),
        sillHeight: r4(sill / 1000), height: r4((head - sill) / 1000), operation: WIN_OP[d.variant ?? 'casement'] ?? 'sideHung'
      }
      if (d.variant !== undefined && !WIN_OP[d.variant]) report.changed(`window ${d.id}`, `of a kind this converter does not know (${d.variant}); written side-hung`)
      // Equal vertical panes are OFP leaves; other divisions stay in the extension.
      // With no division stored, Gridsnap shows two panes above 1500 mm and one below.
      const leaves = d.division === undefined || d.division === 'auto' ? (d.width > 1500 ? 2 : 1) : { v2: 2, v3: 3, cross: 2 }[d.division] ?? 1
      if (leaves > 1 && d.division !== 'cross') o.leaves = leaves
      const ext = d.variant !== undefined ? { variant: d.variant } : {}
      if (leaves > 1 && d.division === undefined) ext.division = null
      const wide = d.width / leaves > WIDEST_HUNG_PANE
      if (d.variant === undefined && (wide || sill <= AT_FLOOR)) {
        o.operation = 'fixed'; ext.variant = null
        report.changed(`window ${d.id}`, `the file does not say how it opens, and ${wide ? `its panes are ${Math.round(d.width / leaves)} mm wide` : 'it starts at the floor'}; written as fixed`)
      }
      Object.assign(ext, unconsumed('window', d, `window ${d.id}`, report))
      if (Object.keys(ext).length) o.extensions = { gridsnap: ext }
      out.openings.push(o)
    }
    for (const a of f.areas) {
      const c = centroidBBox(a.points)
      // OFP's point defines the room, so it must lie inside the outline.
      let pt = a.labelOffset ? { x: c.x + a.labelOffset.x, y: c.y + a.labelOffset.y } : c
      if (!inside(pt, a.points)) {
        const what = a.labelOffset ? 'label point' : 'middle'
        const p = a.labelOffset && inside(c, a.points) ? c : interiorPoint(a.points)
        if (p && inside(p, a.points)) { pt = p; report.info(`area ${a.id}`, `its ${what} is outside its outline; a point inside it used`) } else report.info(`area ${a.id}`, 'no point inside its outline found')
      }
      const raw = a.points.map(p => P(p.x, p.y))
      const ring = cleanRing(raw)
      const o = { id: String(a.id), level: lid, point: P(pt.x, pt.y), derived: { polygon: { outer: ring }, area: r4(Math.abs(shoelace(a.points)) / 1e6) } }
      if (a.name) o.name = a.name
      // null records an absent key, so the way back can leave it absent.
      const ext = { labelOffset: a.labelOffset ?? null, auto: a.auto ?? null, ...unconsumed('area', a, `area ${a.id}`, report) }
      if (ring.length !== raw.length) {
        // Cleaning changed the outline: keep Gridsnap's own points for the way back.
        ext.points = a.points
        report.info(`area ${a.id}`, `outline tidied (${raw.length} -> ${ring.length} points)`)
      }
      if (ring.length < 3 || (ringIssues && ringIssues({ rooms: [o] }).length)) {
        delete o.derived.polygon
        ext.points = a.points
        report.changed(`area ${a.id}`, `its outline crosses itself, so it is written without one`)
      }
      o.extensions = { gridsnap: ext }
      out.rooms.push(o)
    }
    const runs = worktopRuns()
    for (const it of f.furniture) {
      // A Gridsnap TV stands on a foot unless it is mounted on the wall.
      const type = it.kind === 'tv' && it.tv?.mount !== 'wall' ? 'tvStand' : KIND_TYPE[it.kind] ?? 'other'
      const o = {
        id: String(it.id), level: lid, type, vendor: 'gridsnap', catalogId: it.kind, position: P(it.x, it.y),
        width: r4(it.width / 1000), depth: r4(it.depth / 1000)
      }
      if (type === 'other') o.name = it.kind
      // Gridsnap stores a height or mounting height only where it differs from its kind's own.
      const own = builtIn(it.kind, it)
      const base = own.base + (it.elevation ?? 0), height = (it.height && it.height + (gs.version < FULL_HEIGHT_VERSION ? LEGS[it.kind] ?? 0 : 0)) || own.height
      if (height) o.height = r4(height / 1000)
      if (base) o.elevation = r4(base / 1000)
      // Gridsnap: radians clockwise on screen, back facing +y at 0. OFP: degrees
      // clockwise from 12 o'clock, back facing 12 o'clock at 0.
      const rot = ((it.rotation * 180 / Math.PI + 180) % 360 + 360) % 360
      if (r3(rot) !== 0) o.rotation = r3(rot)
      const ext = unconsumed('furniture', it, `furniture ${it.id}`, report)
      const parts = cornerParts(it)
      // The worktop Gridsnap counts in the unit: taken off it, and written over it.
      const slab = slabOf(it.kind)
      if (slab) {
        const top = base + height
        o.height = r4((top - base - slab) / 1000)
        ext.slab = slab
        for (const [i, p] of (parts ?? [it]).entries()) runs.add({ of: i ? `${o.id}.${i}` : o.id, level: lid, centre: P(p.x, p.y), width: p.width / 1000, depth: p.depth / 1000, rotation: p.rotation * 180 / Math.PI, top: top / 1000, thickness: slab / 1000, finish: JSON.stringify(it.finishes?.worktop) })
      }
      if (it.kind === 'stove' && it.stove?.style && it.stove.style !== 'cooker') report.changed(`furniture ${it.id}`, `a hob in a worktop${it.stove.style === 'hob-oven' ? ' over an oven' : ''}, written as a cooker, so the worktop stops either side of it`)
      const units = islandUnits(it)
      if (units) {
        // The island's units alone; its overhang is the worktop's.
        const at = shift(it, [units.dx, units.dy], it.rotation)
        Object.assign(o, { position: P(at.x, at.y), width: r4(units.width / 1000), depth: r4(units.depth / 1000) })
        ext.box = { width: it.width, depth: it.depth, dx: -units.dx, dy: -units.dy }
      }
      if (it.island?.units?.length) report.appOnly(`furniture ${it.id}`, `the ${it.island.units.map(u => u.kind ?? u).join(', ')} in the island kept for Gridsnap only`)
      if (it.kind === 'kitchen-island-waterfall') report.changed(`furniture ${it.id}`, `its waterfall ends are lost; the island's units run to its ends`)
      if (parts) {
        report.changed(`furniture ${it.id}`, `L-shaped corner unit written as ${parts.length} units`)
        parts.forEach((p, i) => {
          const turn = r3(((p.rotation * 180 / Math.PI + 180) % 360 + 360) % 360) % 360
          const { rotation: _, ...rest } = o
          out.items.push({
            ...rest, id: i ? `${o.id}.${i}` : o.id, position: P(p.x, p.y), width: r4(p.width / 1000), depth: r4(p.depth / 1000), ...(turn ? { rotation: turn } : {}),
            extensions: { gridsnap: i ? { partOf: o.id, ...(slab ? { slab } : {}) } : { ...ext, box: { width: it.width, depth: it.depth } } }
          })
        })
        continue
      }
      if (Object.keys(ext).length) o.extensions = { gridsnap: ext }
      out.items.push(o)
    }
    out.worktops.push(...runs.worktops(r4))
    for (const l of f.labels) {
      const o = { id: String(l.id), level: lid, text: l.text, size: r4((l.fontSize ?? 100) / 1000), position: P(l.x, l.y) }
      const ext = unconsumed('label', l, `label ${l.id}`, report)
      if (Object.keys(ext).length) o.extensions = { gridsnap: ext }
      out.labels.push(o)
    }
    for (const d of f.dimensions) {
      out.dimensions.push({
        id: String(d.id), level: lid, from: P(d.x1, d.y1), to: P(d.x2, d.y2), offset: r4(-(d.offset ?? 0) / 1000),
        extensions: { gridsnap: { anchor1: d.anchor1, anchor2: d.anchor2, orientation: d.orientation, ...unconsumed('dimension', d, `dimension ${d.id}`, report) } }
      })
    }
    // A stair whose top is unset rises to the next storey up.
    const above = byLevel[byLevel.findIndex(x => x.f === f) + 1]?.id
    const kept = []
    for (const st of f.stairs ?? []) {
      let to = above
      if (st.to) {
        const named = st.to.kind === 'storey' ? byLevel.find(x => x.f.level === st.to.level) : null
        if (named) to = named.id
        else report.changed(`stair ${st.id}`, `the level it rises to was not understood; taken as the next one up`)
      }
      const before = report.entries.length, o = stairToOfp(st, { from: lid, to }, report)
      if (!o) for (const e of report.entries.slice(before)) if (e.elementId === String(st.id)) e.elementId = lid
      if (!o) { kept.push(st); continue }
      const ext = unconsumed('stair', st, `stair ${st.id}`, report)
      // A spiral's own size, core and landing, for the way back.
      if (st.shape === 'spiral') Object.assign(ext, { length: st.length, layout: st.layout })
      if (Object.keys(ext).length) o.extensions = { gridsnap: ext }
      out.stairs.push(o)
      converted.add(st.id)
      // Gridsnap cuts the stair's footprint out of the floor above by itself, unless
      // told not to or given an opening for it: OFP has to be given one.
      const linked = gs.floors.some(x => (x.floorOpenings ?? []).some(q => q.stair?.id === st.id && q.stair.floorIdx === fi))
      const ring = o.to && st.opening !== 'none' && !linked && wellOf(o)
      if (ring) out.floorOpenings.push({ id: `${o.id}.well`, level: o.to, stair: o.id, polygon: { outer: ring }, extensions: { gridsnap: { well: true } } })
    }
    if (kept.length) out.levels.at(-1).extensions.gridsnap.stairs = kept
    for (const fo of f.floorOpenings ?? []) {
      const raw = fo.points.map(p => P(p.x, p.y)), ring = cleanRing(raw)
      const o = { id: String(fo.id), level: lid, polygon: { outer: ring } }
      const ext = unconsumed('floorOpening', fo, `floor opening ${fo.id}`, report)
      if (fo.stair) {
        // Gridsnap links an opening to its stair as {id, floorIdx}.
        if (converted.has(fo.stair.id)) { o.stair = String(fo.stair.id); ext.follows = true }
        else { ext.stair = fo.stair; report.changed(`floor opening ${fo.id}`, `its link to stair ${fo.stair.id} kept for Gridsnap only`) }
      }
      if (ring.length !== raw.length) { ext.points = fo.points; report.info(`floor opening ${fo.id}`, `outline tidied`) }
      if (Object.keys(ext).length) o.extensions = { gridsnap: ext }
      out.floorOpenings.push(o)
    }
    const lists = Object.keys(f).filter(k => Array.isArray(f[k]) && f[k].length && !['walls', 'doors', 'windows', 'areas', 'furniture', 'labels', 'dimensions', 'floorOpenings', 'stairs', 'guardings'].includes(k))
    if (lists.length) report.appOnly(`floor ${fi}`, `kept for Gridsnap only: ${lists.join(', ')}`)
  })
  for (const k of ['worktops', 'labels', 'dimensions', 'areas', 'stairs', 'floorOpenings']) if (!out[k].length) delete out[k]
  return { out, report: report.lines, entries: [...report.entries, ...appOnlyEntries(out)] }
}
