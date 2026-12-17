// A minimal XML reader and writer, enough for Sweet Home 3D's Home.xml: no
// DOCTYPE, no CDATA, no namespaces. Sweet Home 3D writes single-quoted
// attributes; both quote styles are read.

const ENTITY = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }

function decode (s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|quot|apos|amp);/g, (_, e) => {
    if (e[0] !== '#') return ENTITY[e]
    return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
  })
}

// Returns a root node whose children are the document's top-level elements.
// Each node is { name, attrs, children, text }.
export function parseXml (text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' }
  const stack = [root]
  const re = /<\?[^>]*\?>|<!--[\s\S]*?-->|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:'[^']*'|"[^"]*"))*)\s*(\/?)>|([^<]+)/g
  let m
  while ((m = re.exec(text))) {
    if (m[1]) {
      if (stack.length > 1) stack.pop()
      continue
    }
    if (m[2]) {
      const attrs = {}
      for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:'([^']*)'|"([^"]*)")/g)) attrs[a[1]] = decode(a[2] ?? a[3])
      const el = { name: m[2], attrs, children: [], text: '' }
      stack.at(-1).children.push(el)
      if (!m[4]) stack.push(el)
      continue
    }
    if (m[5]) stack.at(-1).text += decode(m[5])
  }
  return root
}

export const children = (el, name) => el.children.filter(c => c.name === name)

function escapeAttr (v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/'/g, '&apos;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;')
}

function escapeText (v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// An element for the writer: name, attributes (undefined values are left
// out, in insertion order), and children (elements or a text string).
export const el = (name, attrs = {}, kids = []) => ({ name, attrs, kids })

export function serialise (node, indent = '') {
  const attrs = Object.entries(node.attrs).filter(([, v]) => v !== undefined)
    .map(([k, v]) => ` ${k}='${escapeAttr(v)}'`).join('')
  if (typeof node.kids === 'string') return `${indent}<${node.name}${attrs}>${escapeText(node.kids)}</${node.name}>\n`
  if (!node.kids.length) return `${indent}<${node.name}${attrs}/>\n`
  return `${indent}<${node.name}${attrs}>\n${node.kids.map(k => serialise(k, indent + '  ')).join('')}${indent}</${node.name}>\n`
}

export const xmlDocument = root => `<?xml version='1.0'?>\n${serialise(root)}`
