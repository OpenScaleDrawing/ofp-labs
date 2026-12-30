// Per Gridsnap element kind, the keys the converter consumes: reads and maps
// to OFP, or writes to the extension itself under a name it chooses. Every
// other key present on an element is copied verbatim into that element's
// `extensions.gridsnap`, so nothing is dropped silently. Two exceptions are
// left out and reported: a floor's `underlay` (a traced image), and any
// `data:` URL value (an embedded image, possibly a private one).

export const CONSUMED = {
  file: ['version', 'floorModel', 'projectName', 'groundLevel', 'settings', 'floors'],
  floor: ['id', 'name', 'level', 'defaultWallHeight', 'slabThickness', 'walls', 'doors', 'windows', 'areas', 'furniture', 'labels', 'dimensions', 'floorOpenings', 'stairs', 'guardings'],
  guard: ['id', 'type', 'points', 'material', 'height', 'thickness', 'skip'],
  wall: ['id', 'type', 'x1', 'y1', 'x2', 'y2', 'thickness', 'height'],
  door: ['id', 'type', 'wallId', 't', 'width', 'height', 'variant', 'swing', 'hinge', 'glazed'],
  window: ['id', 'type', 'wallId', 't', 'width', 'sillHeight', 'headHeight', 'variant'],
  area: ['id', 'type', 'points', 'name', 'labelOffset', 'auto'],
  furniture: ['id', 'type', 'kind', 'x', 'y', 'width', 'depth', 'height', 'elevation', 'rotation'],
  label: ['id', 'type', 'text', 'fontSize', 'x', 'y'],
  floorOpening: ['id', 'type', 'points', 'stair'],
  stair: ['id', 'type', 'shape', 'turn', 'x', 'y', 'rotation', 'width', 'length', 'steps', 'layout', 'to'],
  dimension: ['id', 'type', 'x1', 'y1', 'x2', 'y2', 'offset', 'orientation', 'anchor1', 'anchor2']
}

// Keys never carried, by element kind.
export const LEFT_OUT = { floor: ['underlay'] }

export const isDataUrl = v => typeof v === 'string' && /^data:/i.test(v)

// A copy of v with every data: URL string removed (object keys deleted, array
// entries dropped), and the paths removed.
export function stripDataUrls (v, at = '') {
  const removed = []
  const go = (x, p) => {
    if (Array.isArray(x)) {
      const out = []
      x.forEach((y, i) => { if (isDataUrl(y)) removed.push(`${p}[${i}]`); else out.push(go(y, `${p}[${i}]`)) })
      return out
    }
    if (x && typeof x === 'object') {
      const out = {}
      for (const [k, y] of Object.entries(x)) { if (isDataUrl(y)) removed.push(`${p}.${k}`); else out[k] = go(y, `${p}.${k}`) }
      return out
    }
    return x
  }
  return { value: go(v, at), removed }
}

// An empty list or a null has nothing to carry: the writer recreates the lists
// Gridsnap needs, empty.
export const isEmptyList = v => Array.isArray(v) && v.length === 0

// The keys of element `el` (of kind `kind`) that go verbatim into its
// extension, with data: URLs stripped. Reports what is left out through
// `report`, naming the element as `name`.
export function unconsumed (kind, el, name, report) {
  const carried = {}
  const consumed = CONSUMED[kind], leftOut = LEFT_OUT[kind] ?? []
  for (const [k, v] of Object.entries(el)) {
    if (consumed.includes(k) || isEmptyList(v) || v === null) continue
    if (leftOut.includes(k)) {
      report.changed(name, `its background image left out`)
      continue
    }
    if (isDataUrl(v)) { report.changed(name, `${k}, an embedded image, left out`); continue }
    const { value, removed } = stripDataUrls(v, k)
    for (const p of removed) report.changed(name, `${p}, an embedded image, left out`)
    carried[k] = value
  }
  return carried
}
