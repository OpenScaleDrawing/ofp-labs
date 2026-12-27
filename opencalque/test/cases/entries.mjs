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

// Every line of the losses has its entries, one for each element the line
// names, and every entry but the appOnly ones kept in extensions comes from a
// line. A line "a, b: what" needs entries for a and b; a file-level line
// needs one file-level entry, or one per element it lists.
export function matchesLosses(losses, entries, ofpId = (id) => id) {
  const left = [...entries]
  const take = (pred) => {
    const i = left.findIndex(pred)
    return i < 0 ? null : left.splice(i, 1)[0]
  }
  for (const line of losses) {
    if (take((e) => e.text === line && e.fileLevel)) continue
    if (left.some((e) => e.text === line && e.elementId !== undefined && e.group === line)) {
      // a file-level line listing elements: as many entries as it names,
      // "views (a, b): …" or "2 image(s): …"
      const count = /^(\d+) /.exec(line)?.[1]
      const named = count ? Number(count) : /\(([^)]*)\)/.exec(line)?.[1].split(', ').length
      ok(Number.isInteger(named) && named > 0, `"${line}": cannot tell how many elements it lists`)
      for (let n = 0; n < named; n++) ok(take((e) => e.text === line && e.elementId !== undefined && e.group === line), `"${line}": ${n} of ${named} entries`)
      continue
    }
    const e = left.find((e) => e.elementId !== undefined && line.endsWith(`: ${e.text}`))
    ok(e, `no entry for "${line}"`)
    const ids = line.slice(0, line.length - e.text.length - 2).split(', ')
    for (const id of ids) ok(take((x) => x.text === e.text && x.elementId === ofpId(id)), `"${line}": no entry for ${id}`)
  }
  equal(left.filter((e) => !(e.kind === 'appOnly' && /^OpenCalque data: /.test(e.text))).map((e) => JSON.stringify(e)), [], 'entries with no line')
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
    name: "OFP to OpenCalque: other software's extension data is changed under the key other-extensions; views and images lost, one entry each",
    run() {
      const ofp = {
        openfloorplan: '0.0.1',
        walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, extensions: { simpledraw: { a: 1 }, other: {}, opencalque: { joins: { a: 'free' } } } }],
        views: [{ id: 'v1', name: 'One' }, { id: 'v2' }],
        images: [{ id: 'i1', source: 'a.png', position: [0, 0], width: 1, height: 1 }],
      }
      const r = toOpenCalque(ofp)
      equal(r.entries.filter((e) => e.key === 'other-extensions').map((e) => [e.kind, e.elementId, e.text]), [['changed', 'w', 'the data other software keeps on it (simpledraw, other) is not converted']], 'keyed entry')
      equal(r.entries.filter((e) => /^the plan's saved views /.test(e.text)).map((e) => [e.kind, e.elementId]), [['lost', 'v1'], ['lost', 'v2']], 'views')
      equal(r.entries.filter((e) => /^an image placed on the plan/.test(e.text)).map((e) => [e.kind, e.elementId]), [['lost', 'i1']], 'images')
      ok(r.losses.includes("the plan's saved views (One, v2) are not converted: OpenCalque has no views of this kind"), `the losses line is unchanged\n${r.losses.join('\n')}`)
    },
  },
  {
    name: 'the refusals are a named export of each converter',
    run() {
      ok(typeof toOfpModule.Refused === 'function' && new toOfpModule.Refused('x') instanceof Error, 'to-ofp Refused')
      ok(typeof toOpenCalqueModule.Refused === 'function' && new toOpenCalqueModule.Refused('x') instanceof Error, 'to-opencalque Refused')
    },
  },
  {
    name: 'a loss listing several elements needs an entry for each, and an entry with no line is caught',
    run() {
      const line = 'a, b: walls laid against each other'
      const what = 'walls laid against each other'
      matchesLosses([line], [{ kind: 'changed', elementId: 'a', text: what, group: what }, { kind: 'changed', elementId: 'b', text: what, group: what }])
      const threw = (fn) => { try { fn() } catch { return true } return false }
      ok(threw(() => matchesLosses([line], [{ kind: 'changed', elementId: 'a', text: what }])), 'a missing second id was not caught')
      ok(threw(() => matchesLosses([], [{ kind: 'lost', fileLevel: true, text: 'x' }])), 'an entry with no line was not caught')
      const views = 'views (One, v2): OpenCalque has no views of this kind'
      const view = (id) => ({ kind: 'lost', elementId: id, text: views, group: views })
      matchesLosses([views], [view('v1'), view('v2')])
      ok(threw(() => matchesLosses([views], [view('v1')])), 'a file-level line listing two elements, with one entry, was not caught')
      const images = '2 image(s): not converted'
      ok(threw(() => matchesLosses([images], [{ kind: 'lost', elementId: 'i1', text: images, group: images }])), 'an image line with one of its two entries was not caught')
    },
  },
  {
    name: "OFP to OpenCalque: lost names only elements left out; an element written that loses a property is changed",
    async run() {
      let lost = 0, changed = 0
      for (const name of await exampleNames()) {
        const r = toOpenCalque(await example(name))
        const written = new Set(r.nodes.map((n) => n.id))
        for (const e of r.entries.filter((e) => e.elementId !== undefined)) {
          if (e.kind === 'lost') { lost++; ok(!written.has(e.elementId), `${name}: ${e.elementId} is written, but "${e.text}" is lost`) }
          if (e.kind === 'changed') { changed++; ok(written.has(e.elementId), `${name}: ${e.elementId} is not written, but "${e.text}" is changed`) }
        }
      }
      const ofp = { openfloorplan: '0.0.1', walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, tags: ['status:new'] }], openings: [{ id: 'o', wall: 'gone', kind: 'door', position: 1, width: 1 }] }
      const r = toOpenCalque(ofp)
      equal(r.entries.filter((e) => e.elementId).map((e) => [e.elementId, e.kind]), [['w', 'changed'], ['o', 'lost']], 'tags on a written wall; an opening left out')
      ok(changed > 0, 'precondition: the examples lose properties of written elements')
    },
  },
  {
    name: 'OpenCalque to OFP: an opening kept in the extension is appOnly; the file-level entry leaves out what is entered elsewhere and bookkeeping',
    run() {
      const doc = clone(sample('house'))
      const page = Object.values(doc.nodes).find((n) => n.type === 'page')
      doc.nodes.free = { id: 'free', type: 'parametric', kind: 'arch.window', parent: page.id, order: 'z0', layer: Object.keys(doc.layers)[0], x: 90000, y: 90000, props: {} }
      const r = toOfp(doc)
      ok(r.ofp.extensions.opencalque.unhosted.some((n) => n.id === 'free'), 'precondition: kept in the extension')
      ok(r.losses.includes("free: arch.window standing in no wall: OFP openings need one, kept in the file's extension only"), 'the losses line is unchanged')
      equal(r.entries.filter((e) => e.elementId === 'free').map((e) => [e.kind, e.app]), [['appOnly', 'opencalque']], 'entry')
      equal(r.entries.filter((e) => e.fileLevel && e.kind === 'appOnly').map((e) => e.text), ['OpenCalque data: layers'], 'file-level entry')
      matchesLosses(r.losses, r.entries)
    },
  },
  {
    name: 'OpenCalque to OFP: an element written under another OFP id is entered under that id',
    run() {
      const doc = clone(sample('house'))
      const page = Object.values(doc.nodes).find((n) => n.type === 'page')
      doc.nodes['a wall'] = { id: 'a wall', type: 'wall', parent: page.id, order: 'z0', layer: Object.keys(doc.layers)[0], a: { x: 0, y: 60000 }, b: { x: 4000, y: 60000 }, thickness: 100, bulge: 500 }
      const r = toOfp(doc)
      const written = r.ofp.walls.find((w) => w.extensions?.opencalque?.bulge === 500)
      ok(written && written.id !== 'a wall', 'precondition: written under another id')
      equal(r.entries.filter((e) => e.elementId === written.id).map((e) => e.kind).sort(), ['appOnly', 'changed'], 'entries under the OFP id')
      ok(!r.entries.some((e) => e.elementId === 'a wall'), 'an entry under the OpenCalque id')
      matchesLosses(r.losses, r.entries, (id) => (id === 'a wall' ? written.id : id))
    },
  },
  {
    name: 'OFP to OpenCalque: an unreadable record of a door or window kept in the extension is lost, not dropped silently',
    run() {
      const ofp = { openfloorplan: '0.0.1', extensions: { opencalque: { unhosted: [{ id: 'u1', type: 'hologram' }, 'junk'] } } }
      const r = toOpenCalque(ofp)
      equal(r.entries.map((e) => [e.kind, e.elementId ?? 'file']), [['lost', 'u1'], ['lost', 'file']], 'entries')
      matchesLosses(r.losses, r.entries)
    },
  },
  {
    name: 'an element that is not written gets only its lost entry, both ways',
    run() {
      const ofp = {
        openfloorplan: '0.0.1', walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }],
        openings: [{ id: 'o', wall: 'gone', kind: 'door', position: 1, width: 0.9, tags: ['status:new'] }],
        items: [{ id: 'i', type: 'sofa', position: [1, 1], host: { wall: 'gone', position: 1 }, tags: ['x'], width: 1, depth: 1 }],
        shapes: [{ id: 's', kind: 'blob', tags: ['y'], confidence: 'low', extensions: { foo: { a: 1 } } }],
        dimensions: [{ id: 'd', of: { element: 'gone', edge: 'left' }, offset: 0.2, tags: ['z'] }],
        labels: [{ id: 'l', text: 'hi', size: 0.2, attachment: { element: 'gone' }, tags: ['q'] }],
      }
      const r = toOpenCalque(ofp)
      for (const id of ['o', 'i', 's', 'd', 'l']) equal(r.entries.filter((e) => e.elementId === id).map((e) => e.kind), ['lost'], `ofp -> opencalque: ${id}`)
      matchesLosses(r.losses, r.entries)
      const doc = clone(sample('house'))
      const page = Object.values(doc.nodes).find((n) => n.type === 'page')
      doc.nodes.dot = { id: 'dot', type: 'polyline', parent: page.id, order: 'z0', layer: Object.keys(doc.layers)[0], points: [{ x: 5, y: 5 }, { x: 5, y: 5 }], smooth: 'spline' }
      const back = toOfp(doc)
      equal(back.entries.filter((e) => e.elementId === 'dot').map((e) => e.kind), ['lost'], 'opencalque -> ofp: a spline of one point')
      matchesLosses(back.losses, back.entries)
    },
  },
  {
    name: 'OpenCalque to OFP: stair entries name the stair by its OFP id',
    run() {
      const doc = clone(sample('studio'))
      const stair = doc.nodes.n_7ylt3fdizh
      ok(stair?.kind === 'arch.stair.u', 'precondition: the studio has a U stair')
      stair.props = { ...stair.props, gap: 100, goes: 'Down' }
      delete doc.nodes.n_7ylt3fdizh
      stair.id = 'x stair'
      doc.nodes['x stair'] = stair
      const r = toOfp(doc)
      const written = r.ofp.stairs.map((s) => s.id)
      equal(written.length, 1, 'precondition: one stair written')
      ok(written[0] !== 'x stair', 'precondition: written under another id')
      equal(r.entries.filter((e) => /U stair|going down/.test(e.text)).map((e) => e.elementId), [written[0], written[0]], 'stair entries')
      matchesLosses(r.losses, r.entries, (id) => (id === 'x stair' ? written[0] : id))
    },
  },
]
