// The guard that keeps Sweet Home 3D's demo homes, and anything made from
// them, out of this repository: no file may carry their author's name, a
// home's name, or the licence line the homes carry. The markers are stored
// encoded so that this file does not itself carry them.

import { readZip, isZip } from '../src/zip.mjs'

const ENCODED = 'WyJwdXliYXJldCIsIjFiZWRyb29tYXBhcnRtZW50d2l0aHJvdW5kd2FsbCIsIjJiZWRyb29tYXBhcnRtZW50IiwiMmJlZHJvb21hcGFydG1lbnR3aXRoYm93d2luZG93IiwiMmJlZHJvb21ob3VzZXdpdGhiYXNlbWVudCIsIjNiZWRyb29tYXBhcnRtZW50IiwiM2JlZHJvb21ob3VzZXdpdGhhdHRpYyIsIjNiZWRyb29taG91c2V3aXRobWV6emFuaW5lIiwiNGJlZHJvb21ob3VzZSIsInN0dWRpbyIsImNjLWJ5IGNyZWF0aXZlIGNvbW1vbnMgYXR0cmlidXRpb24gMy4wIHVucG9ydGVkIGxpY2Vuc2Ugb3IgZ251IGdlbmVyYWwgcHVibGljIGxpY2Vuc2UiXQ=='

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const MARKERS = JSON.parse(Buffer.from(ENCODED, 'base64').toString('utf8'))
const PATTERN = new RegExp(`\\b(?:${MARKERS.map(escape).join('|')})\\b`, 'i')

// Which marker numbers a file's path or content carries; for a zip, its
// entries' names and contents. An empty list means clean.
export function scan (path, bytes) {
  const found = []
  const check = (where, text) => {
    const m = PATTERN.exec(text)
    if (m) found.push(`${where}: marker ${MARKERS.indexOf(m[0].toLowerCase())}`)
  }
  check(`${path} (name)`, path)
  if (isZip(bytes)) {
    let entries
    try {
      entries = readZip(bytes)
    } catch (e) {
      return [`${path}: an unreadable zip (${e.message}), so it cannot be checked`]
    }
    for (const [name, data] of entries) {
      check(`${path}!${name} (name)`, name)
      check(`${path}!${name}`, data.toString('utf8'))
    }
  } else check(path, bytes.toString('utf8'))
  return found
}
