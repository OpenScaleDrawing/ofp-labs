// Accounts for every key of a Gridsnap document after conversion to OFP, by
// reading the OFP output rather than trusting the converter: each key is
// consumed (mapped by the converter), carried (found verbatim in the matching
// OFP element's extensions.gridsnap), empty (an empty list or null), left out
// and reported, or none of these. The last must never happen.

import { CONSUMED, LEFT_OUT, isDataUrl, isEmptyList, stripDataUrls } from './fields.mjs'

const LISTS = [
  ['walls', 'wall', 'walls'], ['doors', 'door', 'openings'], ['windows', 'window', 'openings'], ['areas', 'area', 'rooms'],
  ['furniture', 'furniture', 'items'], ['labels', 'label', 'labels'], ['dimensions', 'dimension', 'dimensions'],
  ['floorOpenings', 'floorOpening', 'floorOpenings'],
  ['stairs', 'stair', 'stairs']
]

const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b))
function sortKeys (v) {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])]))
  return v
}

// Returns { consumed, carried, empty, leftOut, neither }: each a Map from
// "kind.key" to a count.
export function inventory (gs, ofp) {
  const tally = { consumed: new Map(), carried: new Map(), empty: new Map(), leftOut: new Map(), neither: new Map() }
  const add = (bucket, kind, k) => { const key = `${kind}.${k}`; tally[bucket].set(key, (tally[bucket].get(key) ?? 0) + 1) }
  const account = (kind, el, ext) => {
    for (const [k, v] of Object.entries(el)) {
      if (CONSUMED[kind].includes(k)) add('consumed', kind, k)
      else if (isEmptyList(v) || v === null) add('empty', kind, k)
      else if ((LEFT_OUT[kind] ?? []).includes(k) || isDataUrl(v)) add('leftOut', kind, k)
      else if (ext && k in ext && same(ext[k], stripDataUrls(v).value)) add('carried', kind, k)
      else add('neither', kind, k)
    }
  }
  account('file', gs, ofp.extensions?.gridsnap)
  gs.floors.forEach((f, fi) => {
    account('floor', f, ofp.levels?.[fi]?.extensions?.gridsnap)
    for (const [list, kind, ofpList] of LISTS) {
      const byId = new Map((ofp[ofpList] ?? []).map(e => [e.id, e]))
      for (const el of f[list] ?? []) {
        // A stair that was not converted is kept whole in its level's extension.
        const keptWhole = kind === 'stair' && !byId.has(String(el.id)) && (ofp.levels?.[fi]?.extensions?.gridsnap?.stairs ?? []).find(x => x.id === el.id)
        if (keptWhole) { add(same(keptWhole, el) ? 'carried' : 'neither', kind, 'unconverted'); continue }
        account(kind, el, byId.get(String(el.id))?.extensions?.gridsnap)
      }
    }
  })
  return tally
}
