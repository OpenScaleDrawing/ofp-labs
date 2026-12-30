// Recognises a Gridsnap document. A plan fetched from Gridsnap's template service
// comes wrapped as {template: {...listing fields, doc}}; the plan is `doc`.
// A saved project file is the plan itself.

// A file this converter will not read. The message is for a reader.
export class Refused extends Error {}

export function unwrap (json) {
  if (json && typeof json === 'object' && json.template && typeof json.template === 'object') {
    return json.template.doc ?? json.template
  }
  return json
}

export function isGridsnapDoc (doc) {
  return !!doc && typeof doc === 'object' && Array.isArray(doc.floors)
}

// The newest file version this converter has been tried on.
export const NEWEST_VERSION = 50

// Lists a floor may lack altogether.
const MORE = ['stairs', 'guardings', 'floorOpenings']
const number = v => typeof v === 'number' && Number.isFinite(v)
const points = e => Array.isArray(e.points) && e.points.every(p => number(p?.x) && number(p?.y))
// What each element must have for its place to be known.
const NEEDS = {
  walls: e => ['x1', 'y1', 'x2', 'y2', 'thickness'].every(k => number(e[k])),
  doors: e => number(e.t) && number(e.width), windows: e => number(e.t) && number(e.width),
  areas: points, floorOpenings: points, furniture: e => ['x', 'y', 'width', 'depth', 'rotation'].every(k => number(e[k])),
  labels: e => number(e.x) && number(e.y), dimensions: e => ['x1', 'y1', 'x2', 'y2'].every(k => number(e[k])), stairs: e => number(e.x) && number(e.y)
}

const LISTS = ['walls', 'doors', 'windows', 'areas', 'furniture', 'labels', 'dimensions']

// The plan in a parsed file, each floor with every list the converter reads (a
// file may leave out an empty one). Throws Refused on anything else.
export function planOf (json) {
  const doc = unwrap(json)
  if (!isGridsnapDoc(doc)) throw new Refused('not a Gridsnap plan (no floors list)')
  if (!doc.floors.length) throw new Refused('a Gridsnap plan with no floors')
  const floors = doc.floors.map((f, i) => {
    if (!f || typeof f !== 'object' || Array.isArray(f)) throw new Refused(`floor ${i + 1} is not readable`)
    const missing = LISTS.filter(k => f[k] === undefined || f[k] === null)
    const bad = [...LISTS, ...MORE].find(k => f[k] !== undefined && f[k] !== null && !(Array.isArray(f[k]) && f[k].every(e => e && typeof e === 'object' && (NEEDS[k]?.(e) ?? true))))
    if (bad) throw new Refused(`the ${bad} of floor ${i + 1} are not readable`)
    if (!number(f.level) || !number(f.defaultWallHeight)) throw new Refused(`floor ${i + 1} does not say how high it is`)
    return missing.length ? { ...f, ...Object.fromEntries(missing.map(k => [k, []])) } : f
  })
  return { ...doc, floors }
}
