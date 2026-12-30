// What a conversion lost or changed, kept two ways at once: as lines of text for
// the command line, and as entries a page can count and group.
//
// Each entry is { kind, app?, elementId?, fileLevel?, text, group? }:
//   kind      'lost' (left out), 'changed' (written, but not as it was),
//             'appOnly' (kept, but only the app named in `app` can use it),
//             or 'info' (worth saying, not a loss);
//   elementId the OFP element it is about, or fileLevel: true for the file as a
//             whole;
//   group     the shared text of entries split from one line, so a page can
//             show them together.

export const APP = 'gridsnap'

// A name from either format as words: "fridgeFreezer" and "bed-double".
export const words = s => String(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/-/g, ' ').toLowerCase()

export class Report {
  lines = []
  entries = []
  #ids = new Map()

  // The OFP element a label stands for, where it is not the label's last word.
  // null is the file as a whole.
  called (label, elementId) { this.#ids.set(label, elementId) }

  #entry (kind, elementId, text, group) {
    const e = { kind, ...(kind === 'appOnly' ? { app: APP } : {}), ...(elementId == null ? { fileLevel: true } : { elementId: String(elementId) }), text }
    if (group !== undefined) e.group = group
    this.entries.push(e)
  }

  // `label` names the element, as "wall 12" or "floor opening 3"; null for the file.
  #add (kind, label, text) {
    this.lines.push(label === null ? text : `${label}: ${text}`)
    this.#entry(kind, label === null ? null : this.#ids.has(label) ? this.#ids.get(label) : label.slice(label.lastIndexOf(' ') + 1), text)
  }

  lost (label, text) { this.#add('lost', label, text) }
  changed (label, text) { this.#add('changed', label, text) }
  appOnly (label, text) { this.#add('appOnly', label, text) }
  info (label, text) { this.#add('info', label, text) }

  // One line about several elements: an entry for each.
  each (kind, elementIds, text) {
    this.lines.push(`${elementIds.length} × ${text} (${elementIds.join(', ')})`)
    for (const id of elementIds) this.#entry(kind, id, text, text)
  }
}

// One appOnly entry for each element and level that keeps data in
// extensions.gridsnap, and one for the file's own, leaving out what only says
// how the file or element was made, or is in the plan as well.
const BOOKKEEPING = ['version', 'floorModel', 'groundLevel', 'settings', 'slabThickness', 'variant', 'swing', 'hinge', 'auto', 'labelOffset', 'orientation',
  'anchor1', 'anchor2', 'slab', 'of', 'guard', 'box', 'partOf', 'well', 'follows']
export function appOnlyEntries (ofp) {
  const out = []
  const one = (ext, id) => {
    const keys = Object.entries(ext?.[APP] ?? {}).filter(([k, v]) => v !== undefined && v !== null && !BOOKKEEPING.includes(k)).map(([k]) => k)
    if (keys.length) out.push({ kind: 'appOnly', app: APP, ...(id === null ? { fileLevel: true } : { elementId: id }), text: `Gridsnap data: ${keys.join(', ')}` })
  }
  one(ofp.extensions, null)
  for (const list of Object.values(ofp)) {
    if (Array.isArray(list)) for (const el of list) if (typeof el?.id === 'string') one(el.extensions, el.id)
  }
  return out
}
