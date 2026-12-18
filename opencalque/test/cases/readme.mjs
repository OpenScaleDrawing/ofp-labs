import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { equal, ok } from '../lib.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const OUTREACH = join(ROOT, 'outreach')
const readme = () => readFileSync(join(ROOT, 'README.md'), 'utf8')

function filesIn(dir, prefix = '') {
  return readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? filesIn(join(dir, f), `${prefix}${f}/`) : [`${prefix}${f}`]))
}

// The README's table of outreach files: path → its "Opened in OpenCalque" cell.
function table(text) {
  const rows = new Map()
  for (const line of text.split('\n')) {
    const m = /^\| `([^`]+)` \| [^|]+ \| ([^|]+) \|$/.exec(line.trim())
    if (m) rows.set(m[1], m[2].trim())
  }
  return rows
}

const opened = () => JSON.parse(readFileSync(join(OUTREACH, 'opened.json'), 'utf8'))
const openedCell = (entry) => (entry.opened ? `yes, ${entry.by}, ${entry.date}` : 'not yet')

export default [
  {
    name: "every file in outreach/ is in the README's table, and every row is a file",
    run() {
      const files = filesIn(OUTREACH).sort()
      const rows = table(readme())
      ok(files.length > 0, 'outreach/ is empty')
      equal(files.filter((f) => !rows.has(f)), [], 'files missing from the table')
      equal([...rows.keys()].filter((r) => !existsSync(join(OUTREACH, r))), [], 'rows with no file')
    },
  },
  {
    name: "the README's \"Opened in OpenCalque\" column agrees with opened.json",
    run() {
      const entries = opened()
      const rows = table(readme())
      const converted = filesIn(OUTREACH).filter((f) => f.startsWith('from-ofp/') && f.endsWith('.opencalque')).sort()
      equal(Object.keys(entries).sort(), converted, 'opened.json has an entry for each converted file, and no other')
      for (const [file, cell] of rows) equal(cell, entries[file] ? openedCell(entries[file]) : '—', `${file}: opened column`)
      const none = Object.values(entries).every((e) => !e.opened)
      equal(readme().includes("None of the converter's outputs has been opened in OpenCalque"), none, 'the status line says whether anything has been opened')
    },
  },
  {
    name: "the README lists the SVGs the renderer reported on, and only those",
    run() {
      const renders = JSON.parse(readFileSync(join(OUTREACH, 'renders.json'), 'utf8'))
      const text = readme()
      const [from, to] = [text.indexOf('**What the renderer reported**'), text.indexOf('**Example 03 is drawn two ways.**')]
      ok(from >= 0 && to > from, 'the README has no "What the renderer reported" section, or it has lost the paragraph after it')
      const section = text.slice(from, to)
      for (const r of renders) {
        const name = r.svg.split('/').pop()
        const said = readFileSync(join(OUTREACH, r.svg.replace(/\.svg$/, '.render.txt')), 'utf8')
        equal(r.reported, !/^The renderer reported nothing\.\n$/.test(said), `${r.svg}: renders.json agrees with its .render.txt`)
        equal(section.includes(name), r.reported, `${r.svg}: listed in the README if and only if the renderer reported on it`)
      }
    },
  },
]
