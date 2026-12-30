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
    const bad = LISTS.find(k => !missing.includes(k) && !(Array.isArray(f[k]) && f[k].every(e => e && typeof e === 'object')))
    if (bad) throw new Refused(`the ${bad} of floor ${i + 1} are not readable`)
    return missing.length ? { ...f, ...Object.fromEntries(missing.map(k => [k, []])) } : f
  })
  return { ...doc, floors }
}
