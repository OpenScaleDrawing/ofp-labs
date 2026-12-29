// What OpenCalque works out from a drawing's geometry rather than storing:
// which wall a door or window is in, how big an object of a kind is, how a
// wall's thickness lies about its line, and whether an old drawing needs a
// migration first. Each mirrors a function of OpenCalque 2.30.0 (named below),
// which a converter inside OpenCalque would call instead.

import { KINDS } from './tables.mjs'
import { add, cross, dot, length, place, sub, unit } from './frame.mjs'

// OpenCalque's `wallSides`: how far a wall's faces lie either side of its line,
// left and right as it runs from a to b on screen.
export function wallSides(wall) {
  const t = wall.thickness
  if (wall.justify === 'left') return { left: 0, right: t }
  if (wall.justify === 'right') return { left: t, right: 0 }
  return { left: t / 2, right: t / 2 }
}

// OpenCalque's `middleAcross`: how far across its line the middle of a wall's
// thickness is, positive to the right of a→b on screen.
export const middleAcross = (wall) => {
  const { left, right } = wallSides(wall)
  return (right - left) / 2
}

// A straight wall's course: where a point is along it, and across it (positive
// to the right). Curved walls are followed by their chord.
export function course(wall) {
  const d = unit(sub(wall.b, wall.a))
  return {
    length: length(sub(wall.b, wall.a)),
    d,
    project: (p) => ({ along: dot(sub(p, wall.a), d), across: cross(d, sub(p, wall.a)) }),
    at: (s, across = 0) => add(add(wall.a, { x: d.x * s, y: d.y * s }), { x: -d.y * across, y: d.x * across }),
  }
}

const isPlanRoot = (node) => node?.type === 'page' || node?.type === 'component' || node?.type === 'level'

export function rootOf(doc, id) {
  let node = id === null || id === undefined ? undefined : doc.nodes[id]
  for (let hops = 0; node && !isPlanRoot(node) && hops < 1000; hops++) node = node.parent === null ? undefined : doc.nodes[node.parent]
  return isPlanRoot(node) ? node : undefined
}

const byOrder = (a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)

export function childrenOf(doc, id) {
  return Object.values(doc.nodes).filter((n) => n.parent === id).sort(byOrder)
}

// What a plan root draws, in the drawing's order, through any groups
// (OpenCalque's `leavesOf`).
export function leavesOf(doc, rootId) {
  const walk = (id) => childrenOf(doc, id).flatMap((n) => (n.type === 'group' || n.type === 'mosaic' ? walk(n.id) : [n]))
  return walk(rootId)
}

// OpenCalque's `resolveParams`: props completed with the kind's defaults, a
// value of another type or not among its options read as the default.
export function resolveProps(kind, props = {}) {
  const out = {}
  for (const p of KINDS[kind]?.params ?? []) {
    const v = props[p.key]
    const valid = p.type === 'list' ? Array.isArray(v) : typeof v === typeof p.default && (!p.options || p.options.includes(v))
    out[p.key] = valid ? v : p.default
  }
  return out
}

const atLeast = (min, v) => Math.max(min, v)

// The stretch of its wall an opening cuts, ends on the drawing (OpenCalque's
// `openingSpan`): along its own x from 0 to its width.
export function openingSpan(node) {
  if (node.type !== 'parametric' || KINDS[node.kind]?.role !== 'opening') return null
  const width = atLeast(1, resolveProps(node.kind, node.props).width)
  return [place({ x: 0, y: 0 }, node), place({ x: width, y: 0 }, node)]
}

// The part of a wall's line a span lying inside the wall covers (OpenCalque's
// `overlap`): null unless both ends lie between its faces.
export function overlap(wall, span) {
  // a wall with no thickness of its own (an older format's wall type) holds nothing
  if (!Number.isFinite(wall.thickness)) return null
  const c = course(wall)
  if (c.length < 1e-6) return null
  const { left, right } = wallSides(wall)
  const ts = []
  for (const p of span) {
    const { along, across } = c.project(p)
    if (across < -left - 1e-6 || across > right + 1e-6) return null
    ts.push(along)
  }
  const from = Math.max(0, Math.min(...ts))
  const to = Math.min(c.length, Math.max(...ts))
  return to - from > 1e-6 ? [from, to] : null
}

// The wall an opening sits in (OpenCalque's `hostWall`): the first wall of its
// plan, in the drawing's order, that holds both ends of its span.
export function hostOf(doc, node) {
  const span = openingSpan(node)
  if (!span) return null
  const root = rootOf(doc, node.parent)
  if (!root) return null
  return leavesOf(doc, root.id).find((n) => n.type === 'wall' && overlap(n, span)) ?? null
}

// An object's plan outline in its own frame, from its kind's box: the size
// across (w) and front to back (d), and the centre, all in millimetres. Null
// for a kind the table does not size.
export function sizeOf(kind, props) {
  // On its foot, a television is as deep as the foot: a fifth of its width, within limits.
  if (kind === 'furn.tv' && props?.foot) {
    const w = props.width ?? 1230
    const d = Math.min(300, Math.max(120, w * 0.2))
    return { w, d, centre: { x: w / 2, y: d / 2 } }
  }
  const row = KINDS[kind]
  if (!row?.box) return null
  const p = resolveProps(kind, props)
  const value = (k) => (typeof k === 'number' ? k : atLeast(1, p[k]))
  const [shape, a, b, c, e] = row.box
  if (shape === 'corner') {
    const [w, d] = [value(a), value(b)]
    return { w, d, centre: { x: w / 2, y: d / 2 } }
  }
  if (shape === 'centre') {
    const [w, d] = [value(a), value(b)]
    return { w, d, centre: { x: 0, y: 0 } }
  }
  if (shape === 'diameter') {
    const w = value(a)
    return { w, d: w, centre: { x: 0, y: 0 } }
  }
  if (shape === 'at') return { w: c, d: e, centre: { x: a, y: b } }
  if (shape === 'cornerSofa') {
    // OpenCalque's `cornerSofaSize`: no side shorter than its depth, an arm and a seat.
    const depth = Math.min(1500, Math.max(2 * 170 + 200, p.depth))
    const least = depth + 170 + 300
    const [w, d] = [atLeast(least, p.length), atLeast(least, p.returnLength)]
    return { w, d, centre: { x: w / 2, y: d / 2 } }
  }
  return null
}

// What OpenCalque's reader would change in a drawing of an older format, as it
// brings it up to 19 (`migrations.ts`), as far as this converter reads it. By
// default a drawing that needs any of it is refused: opening and saving it in
// OpenCalque does the migration properly. Read with best effort, it is
// converted as it stands, and each reason is reported.
//
// Not checked: the repairs to view lines (format 6), which touch only
// elevations and views, and this converter leaves those out anyway. Format 19
// added floor openings (a slab's `hole`) and changes nothing in a drawing of
// 18, so an 18 is read as it stands.
export const FORMAT_VERSION = 19
const FORMER_KINDS = ['arch.sink', 'arch.hob', 'arch.dishwasher']

// Why a drawing's format version cannot be read at all, or null.
export function versionProblem(doc) {
  const v = doc.version
  if (!Number.isInteger(v) || v < 1) return `its format version (${JSON.stringify(v)}) is not one OpenCalque writes`
  return null
}

// Why a newer drawing may hold what this converter does not know, or null.
export function newerFormat(doc) {
  const v = doc.version
  return v > FORMAT_VERSION ? `it is format ${v}, newer than ${FORMAT_VERSION}, the newest this converter knows` : null
}

// Every older-format change OpenCalque would make as it opens the drawing.
export function migrationReasons(doc) {
  const v = doc.version
  const nodes = Object.values(doc.nodes)
  const reasons = []
  if (v < 2 && nodes.some((n) => n.type === 'instance' && n.style !== undefined)) reasons.push('it is format 1 and places a component with a style of its own')
  if (v < 2 && nodes.some((n) => n.layer !== undefined && n.type !== 'component' && rootOf(doc, n.parent)?.type === 'component')) reasons.push('it is format 1 and has something inside a component on a layer')
  if ('wallTypes' in doc || nodes.some((n) => n.type === 'wall' && ('wallType' in n || 'overrides' in n))) reasons.push('it has wall types, which OpenCalque replaced in format 2')
  if (v < 5 && nodes.some((n) => n.type === 'parametric' && n.kind === 'arch.desk')) reasons.push(`it is format ${v} and has a desk, which drew its own chair before format 5`)
  if (v < 10 && doc.materials?.default && nodes.some((n) => n.type === 'wall' && !(typeof n.material === 'string' && doc.materials[n.material]))) reasons.push(`it is format ${v} and has walls drawn in its "default" material, which format 10 changed`)
  if (v < 11 && nodes.some((n) => 'tag' in n)) reasons.push(`it is format ${v} and has door or window tags, which format 11 changed`)
  if (v < 14 && nodes.some((n) => n.type === 'parametric' && FORMER_KINDS.includes(n.kind))) reasons.push(`it is format ${v} and has sinks, hobs or dishwashers, which format 14 made base units`)
  return reasons
}

// The first reason to refuse the drawing by default, or null.
export function migrationNeeded(doc) {
  return versionProblem(doc) ?? newerFormat(doc) ?? migrationReasons(doc)[0] ?? null
}
