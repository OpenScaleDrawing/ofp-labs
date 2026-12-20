// Report entries: the converters' notes as data a page can count and group.
//
// Each entry is { kind, app?, elementId?, fileLevel?, text, group?, key? }:
//   kind      'lost' (left out), 'changed' (written as something else),
//             'appOnly' (kept, but only the app named in `app` can use it),
//             or 'info' (worth saying, not a loss);
//   elementId the element it is about, or fileLevel: true for the file as a
//             whole;
//   group     the shared text of entries split from one list, so a page can
//             show them together;
//   key       a fixed name for a kind of entry a page must recognise without
//             reading its text.
// The losses stay as they were; entries are a second view of the same facts.

export function entryOf(kind, elementId, text, group, key) {
  const e = elementId == null ? { kind, fileLevel: true, text } : { kind, elementId: String(elementId), text }
  if (group !== undefined) e.group = group
  if (key !== undefined) e.key = key
  return e
}

// One appOnly entry for each element, level and view that keeps data in
// extensions[app], and one for the file's own extensions[app], leaving out
// the file's keys named in fileKeysNotEntered (none left: no entry).
export function appOnlyEntries(ofp, app, appName, { fileKeysNotEntered = [] } = {}) {
  const out = []
  const one = (ext, id, skip = []) => {
    const data = ext?.[app]
    if (!data || typeof data !== 'object') return
    const keys = Object.keys(data).filter((k) => !skip.includes(k))
    if (!keys.length) return
    out.push({ kind: 'appOnly', app, ...(id == null ? { fileLevel: true } : { elementId: String(id) }), text: `${appName} data: ${keys.join(', ')}` })
  }
  one(ofp.extensions, null, fileKeysNotEntered)
  for (const list of Object.values(ofp)) {
    if (!Array.isArray(list)) continue
    for (const el of list) if (el && typeof el === 'object' && typeof el.id === 'string') one(el.extensions, el.id)
  }
  return out
}
