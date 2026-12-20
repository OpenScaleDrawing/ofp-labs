// The report entries both converters return beside their losses: their shape,
// that they say what the losses say, and the entries a page relies on.

import * as toOfpModule from '../../src/to-ofp.mjs'
import * as toOpenCalqueModule from '../../src/to-opencalque.mjs'
import { toOfp } from '../../src/to-ofp.mjs'
import { toOpenCalque } from '../../src/to-opencalque.mjs'
import { SAMPLE_NAMES, clone, equal, example, exampleNames, ok, sample } from '../lib.mjs'

const KINDS = new Set(['lost', 'changed', 'appOnly', 'info'])
const FIELDS = new Set(['kind', 'app', 'elementId', 'fileLevel', 'text', 'group', 'key'])

export function entryProblems(entries) {
  const problems = []
  for (const e of entries) {
    const at = JSON.stringify(e)
    if (!KINDS.has(e.kind)) problems.push(`kind: ${at}`)
    if (typeof e.text !== 'string' || !e.text) problems.push(`text: ${at}`)
    if ((e.fileLevel === true) === (typeof e.elementId === 'string')) problems.push(`exactly one of elementId and fileLevel: ${at}`)
    if ((e.kind === 'appOnly') !== (e.app === 'opencalque')) problems.push(`app: ${at}`)
    for (const k of Object.keys(e)) if (!FIELDS.has(k)) problems.push(`field ${k}: ${at}`)
  }
  return problems
}

// Every line of the losses has its entries, and every entry but the appOnly
// ones comes from a line.
function matchesLosses(losses, entries) {
  const told = entries.filter((e) => e.kind !== 'appOnly')
  for (const line of losses) ok(told.some((e) => line === e.text || line.endsWith(`: ${e.text}`)), `no entry for "${line}"`)
  for (const e of told) ok(losses.some((line) => line === e.text || line.endsWith(`: ${e.text}`)), `an entry with no line: ${JSON.stringify(e)}`)
}

// house.opencalque with its page's contents moved onto one level that has a slab.
function houseOnALevel() {
  const doc = clone(sample('house'))
  const page = Object.values(doc.nodes).find((n) => n.type === 'page')
  for (const n of Object.values(doc.nodes)) if (n.parent === page.id) n.parent = 'lv'
  doc.nodes.lv = { id: 'lv', type: 'level', parent: page.id, order: 'a0', name: 'Ground', height: 2700, slab: 200 }
  return doc
}

const levelEntries = (r) => r.entries.filter((e) => e.kind === 'appOnly' && (r.ofp.levels ?? []).some((l) => l.id === e.elementId))

export default [
  {
    name: 'OpenCalque to OFP: every sample gives well-formed entries matching its losses, incomplete, with no warnings',
    run() {
      for (const name of SAMPLE_NAMES) {
        const r = toOfp(sample(name))
        equal(entryProblems(r.entries), [], `${name}: entries`)
        matchesLosses(r.losses, r.entries)
        equal([r.complete, r.warnings], [false, []], `${name}: complete and warnings`)
        ok(r.entries.some((e) => e.kind === 'appOnly' && e.fileLevel), `${name}: no file-level appOnly entry`)
      }
    },
  },
  {
    name: 'OFP to OpenCalque: every example gives well-formed entries matching its losses, complete, with no warnings',
    async run() {
      let n = 0
      for (const name of await exampleNames()) {
        const r = toOpenCalque(await example(name))
        equal(entryProblems(r.entries), [], `${name}: entries`)
        matchesLosses(r.losses, r.entries)
        equal([r.complete, r.warnings], [true, []], `${name}: complete and warnings`)
        n += r.entries.length
      }
      ok(n > 0, 'precondition: the examples gave no entries at all')
    },
  },
  {
    name: 'OpenCalque to OFP: what only OpenCalque can use is appOnly, per element, for the file, and per level',
    run() {
      const r = toOfp(sample('house'))
      const app = r.entries.filter((e) => e.kind === 'appOnly')
      ok(app.some((e) => e.elementId), 'no element appOnly entry')
      equal(app.filter((e) => e.fileLevel).length, 1, 'file-level appOnly entries')
      equal(new Set(app.filter((e) => e.elementId).map((e) => e.elementId)).size, app.filter((e) => e.elementId).length, 'one per element')
      // house has no level node: its one level comes from the page, with no extension
      equal(levelEntries(r).length, 0, 'house: level entries')
      const onLevel = toOfp(houseOnALevel())
      equal(onLevel.ofp.levels.map((l) => l.id), ['lv'], 'precondition: the synthetic house has one level, from its level node')
      equal(levelEntries(onLevel).map((e) => [e.elementId, e.text]), [['lv', 'OpenCalque data: slab']], 'synthetic house: level entries')
    },
  },
  {
    name: 'OpenCalque to OFP: changed and lost follow the losses, and a pair of walls is one entry for each',
    run() {
      const r = toOfp(sample('house'))
      for (const e of r.entries.filter((e) => e.kind !== 'appOnly')) {
        if (/: left out$|not converted/.test(e.text)) equal(e.kind, 'lost', e.text)
        if (/\b(drawn|written) as\b/.test(e.text) && !/left out$/.test(e.text)) equal(e.kind, 'changed', e.text)
      }
      const doc = clone(sample('house'))
      const page = Object.values(doc.nodes).find((n) => n.type === 'page')
      doc.nodes.za = { id: 'za', type: 'wall', parent: page.id, order: 'z0', layer: Object.keys(doc.layers)[0], a: { x: 0, y: 50000 }, b: { x: 4000, y: 50000 }, thickness: 100 }
      doc.nodes.zb = { id: 'zb', type: 'wall', parent: page.id, order: 'z1', layer: Object.keys(doc.layers)[0], a: { x: 0, y: 50100 }, b: { x: 4000, y: 50100 }, thickness: 100 }
      const pair = toOfp(doc)
      ok(pair.losses.some((l) => l.startsWith('za, zb: walls laid against each other')), `precondition: the pair is reported\n${pair.losses.join('\n')}`)
      const entries = pair.entries.filter((e) => /^walls laid against each other/.test(e.text) && ['za', 'zb'].includes(e.elementId))
      equal(entries.map((e) => [e.kind, e.elementId, e.group === e.text]), [['changed', 'za', true], ['changed', 'zb', true]], 'pair entries')
      ok(pair.entries.every((e) => !/, /.test(e.elementId ?? '')), 'an elementId holds a list')
    },
  },
  {
    name: 'OpenCalque to OFP: a node type this converter does not know is lost, under its id',
    run() {
      const doc = clone(sample('house'))
      const page = Object.values(doc.nodes).find((n) => n.type === 'page')
      doc.nodes.zz = { id: 'zz', type: 'hologram', parent: page.id, order: 'z0' }
      const r = toOfp(doc)
      equal(r.entries.filter((e) => e.elementId === 'zz').map((e) => [e.kind, e.text]), [['lost', 'a hologram: OFP has no equivalent, left out']], 'entry')
    },
  },
  {
    name: "OFP to OpenCalque: other software's extension data is lost under the key other-extensions; views and images one entry each",
    run() {
      const ofp = {
        openfloorplan: '0.0.1',
        walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, extensions: { simpledraw: { a: 1 }, other: {}, opencalque: { joins: { a: 'free' } } } }],
        views: [{ id: 'v1', name: 'One' }, { id: 'v2' }],
        images: [{ id: 'i1', source: 'a.png', position: [0, 0], width: 1, height: 1 }],
      }
      const r = toOpenCalque(ofp)
      equal(r.entries.filter((e) => e.key === 'other-extensions').map((e) => [e.kind, e.elementId, e.text]), [['lost', 'w', 'extension data of simpledraw, other: not converted']], 'keyed entry')
      equal(r.entries.filter((e) => /^views /.test(e.text)).map((e) => [e.kind, e.elementId]), [['lost', 'v1'], ['lost', 'v2']], 'views')
      equal(r.entries.filter((e) => /image\(s\)/.test(e.text)).map((e) => [e.kind, e.elementId]), [['lost', 'i1']], 'images')
      ok(r.losses.includes('views (One, v2): OpenCalque has no views of this kind'), `the losses line is unchanged\n${r.losses.join('\n')}`)
    },
  },
  {
    name: 'the refusals are a named export of each converter',
    run() {
      ok(typeof toOfpModule.Refused === 'function' && new toOfpModule.Refused('x') instanceof Error, 'to-ofp Refused')
      ok(typeof toOpenCalqueModule.Refused === 'function' && new toOpenCalqueModule.Refused('x') instanceof Error, 'to-opencalque Refused')
    },
  },
]
