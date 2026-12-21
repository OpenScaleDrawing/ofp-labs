// src/ (and the vendored code it imports) runs in a browser as it is, and
// each conversion gives the same output every time.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serialiseOfp, toOfp } from '../../src/to-ofp.mjs'
import { assemble, docIdFromHash, serialiseOpenCalque, toOpenCalque } from '../../src/to-opencalque.mjs'
import { SAMPLE_NAMES, clone, equal, example, exampleNames, ok, sample } from '../lib.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const ALLOWED = [join(ROOT, 'src'), join(ROOT, 'vendor')]

// What would stop a module running in a browser, or make its output differ
// from run to run: a Node global (however it is reached), a non-relative or
// computed import, an import leaving src/ and vendor/, a clock, a timer,
// randomness, or output that depends on the locale.
const NOT_IN_A_BROWSER = [
  [/\bprocess\b/, 'process'], [/\bBuffer\b/, 'Buffer'], [/\brequire\s*\(/, 'require'], [/\b__dirname\b|\b__filename\b/, '__dirname'],
  [/\bimport\s*\(\s*(?!['"])/, 'a computed import'],
  [/\bDate\b/, 'a clock (Date)'], [/\bperformance\b/, 'a clock (performance)'], [/\b(setTimeout|setInterval|setImmediate|queueMicrotask)\b/, 'a timer'],
  [/Math\.random/, 'randomness'], [/getRandomValues|randomUUID/, 'randomness'], [/\bIntl\b|\btoLocale\w*|\blocaleCompare\b/, 'the locale'],
]

export function browserProblems(files, allowed = ALLOWED) {
  const problems = []
  for (const [path, text] of files) {
    for (const [re, what] of NOT_IN_A_BROWSER) if (re.test(text)) problems.push(`${path}: ${what}`)
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)) {
      const spec = m[1]
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        problems.push(`${path}: imports ${spec}`)
        continue
      }
      const target = join(dirname(path), spec)
      if (!allowed.some((root) => target.startsWith(root))) problems.push(`${path}: imports ${spec}, outside src/ and vendor/`)
      else if (!existsSync(target)) problems.push(`${path}: imports ${spec}, which is not there`)
    }
  }
  return problems
}

const read = (path) => [path, readFileSync(path, 'utf8')]
const codeIn = (dir) => readdirSync(dir, { recursive: true }).filter((n) => /\.m?js$/.test(n)).map((n) => read(join(dir, n)))
const codeFiles = () => [...codeIn(join(ROOT, 'src')), ...codeIn(join(ROOT, 'vendor'))]

export default [
  {
    name: 'nothing in src/ or the vendored code needs Node, imports a package, reads a clock or uses randomness',
    run() {
      const files = codeFiles()
      ok(files.length >= 8, `precondition: only ${files.length} files`)
      equal(browserProblems(files), [], 'problems')
    },
  },
  {
    name: 'the browser check reads subfolders of src/',
    run() {
      const root = mkdtempSync(join(tmpdir(), 'src-'))
      try {
        mkdirSync(join(root, 'deeper'))
        writeFileSync(join(root, 'deeper', 'p.mjs'), 'export const t = Date.now()\n')
        equal(browserProblems(codeIn(root), [root]).map((p) => p.slice(root.length + 1)), [`deeper${sep}p.mjs: a clock (Date)`], 'found')
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
  },
  {
    name: 'the browser check finds each thing it looks for',
    run() {
      const planted = [
        "import { createHash } from 'node:crypto'", "import x from 'ajv'", "const y = await import('fs')", "import '../bin/spec.mjs'", "import './nowhere.mjs'",
        'process.env.X', 'Buffer.from(x)', "require('x')", '__dirname', 'new Date()', 'performance.now()', 'Math.random()', 'crypto.getRandomValues(a)',
        'process?.env.X', "typeof process !== 'undefined'", "globalThis['process']", 'const m = await import(name)', 'setTimeout(f, 1)', 'queueMicrotask(f)',
        'new Intl.NumberFormat()', 'n.toLocaleString()', 'a.localeCompare(b)',
      ]
      for (const line of planted) equal(browserProblems([[join(ROOT, 'src', 'planted.mjs'), line]]).length, 1, `not caught: ${line}`)
    },
  },
  {
    name: 'each conversion gives the same bytes and entries twice, and from a fresh module',
    async run() {
      const fresh = async (name, n) => import(new URL(`../../src/${name}?fresh=${n}`, import.meta.url).href)
      const [a, b] = [await fresh('to-ofp.mjs', 1), await fresh('to-ofp.mjs', 2)]
      const [c, d] = [await fresh('to-opencalque.mjs', 1), await fresh('to-opencalque.mjs', 2)]
      for (const name of SAMPLE_NAMES) {
        const runs = [toOfp, toOfp, a.toOfp, b.toOfp].map((fn) => fn(clone(sample(name))))
        for (const r of runs.slice(1)) equal([serialiseOfp(r.ofp), r.losses, r.entries], [serialiseOfp(runs[0].ofp), runs[0].losses, runs[0].entries], `${name} -> ofp`)
      }
      const id = docIdFromHash('0123456789abcdef')
      const names = await exampleNames()
      ok(names.length >= 4, 'precondition: the examples')
      for (const name of names) {
        const ofp = await example(name)
        const runs = [toOpenCalque, toOpenCalque, c.toOpenCalque, d.toOpenCalque].map((fn) => fn(clone(ofp)))
        const text = (lists) => serialiseOpenCalque(assemble(lists, id))
        for (const r of runs.slice(1)) equal([text(r), r.entries], [text(runs[0]), runs[0].entries], `${name} -> opencalque`)
      }
    },
  },
]
