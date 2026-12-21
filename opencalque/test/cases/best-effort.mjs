// Reading drawings of other formats with best effort: each reason OpenCalque
// would migrate (or a newer format) is a warning, the drawing is read as
// format 18, and what comes out passes OFP's checks. Without best effort the
// same drawings are refused, as before.

import { migrationNeeded } from '../../src/adapter.mjs'
import { checkOfp } from '../../src/checks.mjs'
import { Refused, toOfp } from '../../src/to-ofp.mjs'
import { clone, equal, ok, sample, spec } from '../lib.mjs'

const pageOf = (doc) => Object.values(doc.nodes).find((n) => n.type === 'page')
const layerOf = (doc) => Object.keys(doc.layers)[0]
const add = (doc, node) => {
  doc.nodes[node.id] = { parent: pageOf(doc).id, order: `z${Object.keys(doc.nodes).length}`, layer: layerOf(doc), ...node }
}
const sink = (doc) => add(doc, { id: 'old_sink', type: 'parametric', kind: 'arch.sink', x: 500, y: 500, props: {} })

// Each builds a drawing that needs exactly one migration, from a sample that
// needs none.
const TRIGGERS = {
  'format 1, a component placed with a style': () => {
    const doc = clone(sample('studio'))
    Object.values(doc.nodes).find((n) => n.type === 'instance').style = { stroke: '#ff0000' }
    return doc
  },
  'format 1, something inside a component on a layer': () => {
    const doc = clone(sample('studio'))
    Object.values(doc.nodes).find((n) => n.parent === 'table').layer = 'furniture'
    return doc
  },
  'wall types': () => {
    const doc = clone(sample('house'))
    doc.wallTypes = { t: { name: 'Brick', thickness: 200 } }
    return doc
  },
  'format 4, a desk': () => ({ ...clone(sample('house')), version: 4 }),
  'format 9, walls in the "default" material': () => {
    const doc = { ...clone(sample('house')), version: 9 }
    doc.materials = { ...doc.materials, default: { id: 'default', name: 'Default' } }
    return doc
  },
  'format 10, door or window tags': () => {
    const doc = { ...clone(sample('house')), version: 10 }
    Object.values(doc.nodes).find((n) => n.type === 'parametric').tag = 'D1'
    return doc
  },
  'format 13, a sink': () => {
    const doc = { ...clone(sample('house')), version: 13 }
    sink(doc)
    return doc
  },
}

// Wall types in use: walls whose thickness comes from their type, with none of their own.
function oldWallTypes() {
  const doc = clone(sample('house'))
  doc.wallTypes = { t: { name: 'Brick', thickness: 200 } }
  const walls = Object.values(doc.nodes).filter((n) => n.type === 'wall')
  for (const w of walls.slice(0, 3)) {
    w.wallType = 't'
    delete w.thickness
  }
  return { doc, typed: walls.slice(0, 3).map((w) => w.id) }
}

async function passesChecks(result, label) {
  const check = checkOfp(result.ofp, await spec())
  equal(check.errors, [], `${label}: OFP's checks`)
  ok(!/null|NaN/.test(JSON.stringify(result.ofp.walls ?? [])), `${label}: a wall has no number where one is needed`)
}

function refusal(fn) {
  try {
    fn()
  } catch (e) {
    return e
  }
  return null
}

export default [
  {
    name: 'best effort: each older-format reason, one at a time, is one migration warning, and the output passes',
    async run() {
      for (const [label, make] of Object.entries(TRIGGERS)) {
        const doc = make()
        const why = migrationNeeded(doc)
        ok(why, `${label}: precondition: the drawing needs a migration`)
        const r = toOfp(doc, { bestEffort: true })
        equal(r.warnings, [{ kind: 'migration', reason: why }], `${label}: warnings`)
        equal(r.complete, false, `${label}: complete`)
        await passesChecks(r, label)
      }
    },
  },
  {
    name: 'best effort: two reasons at once are two warnings',
    async run() {
      const doc = { ...clone(sample('house')), version: 4 }
      sink(doc)
      const r = toOfp(doc, { bestEffort: true })
      equal(r.warnings.map((w) => w.kind), ['migration', 'migration'], 'warnings')
      ok(/desk/.test(r.warnings[0].reason) && /sinks/.test(r.warnings[1].reason), `reasons: ${JSON.stringify(r.warnings)}`)
      await passesChecks(r, 'desk and sink')
    },
  },
  {
    name: 'best effort: a newer format is read as 18, with a newer-format warning, and the output passes',
    async run() {
      const r = toOfp({ ...clone(sample('house')), version: 19 }, { bestEffort: true })
      equal(r.warnings, [{ kind: 'newer-format', version: 19, known: 18 }], 'warnings')
      equal(r.ofp.extensions.opencalque.formatVersion, 19, 'the version read is kept in the extension')
      await passesChecks(r, 'format 19')
    },
  },
  {
    name: 'best effort: walls that take their thickness from a wall type are left out as lost, and the output passes',
    async run() {
      const { doc, typed } = oldWallTypes()
      const r = toOfp(doc, { bestEffort: true })
      equal(r.warnings.map((w) => w.kind), ['migration'], 'warnings')
      for (const id of typed) {
        ok(!(r.ofp.walls ?? []).some((w) => w.id === id || w.id.startsWith(`${id}-`)), `${id} was written`)
        equal(r.entries.filter((e) => e.elementId === id).map((e) => e.kind), ['lost'], `${id}: entries`)
      }
      ok((r.ofp.walls ?? []).length > 0, 'precondition: the other walls are written')
      await passesChecks(r, 'old wall types')
    },
  },
  {
    name: 'without best effort the same drawings are refused, with the same message as before',
    run() {
      const docs = { ...TRIGGERS, 'format 19': () => ({ ...clone(sample('house')), version: 19 }), 'wall types in use': () => oldWallTypes().doc }
      for (const [label, make] of Object.entries(docs)) {
        const doc = make()
        const e = refusal(() => toOfp(doc))
        ok(e instanceof Refused, `${label}: not refused`)
        equal(e.message, `refused: ${migrationNeeded(doc)}. Open the drawing in OpenCalque and save it, then convert the saved file.`, `${label}: message`)
      }
    },
  },
  {
    name: 'a version that is not a whole number from 1 up is refused, with best effort too',
    run() {
      for (const version of [0, -1, 1.5, '18', null, undefined]) {
        const doc = { ...clone(sample('house')), version }
        for (const bestEffort of [false, true]) {
          const e = refusal(() => toOfp(doc, { bestEffort }))
          ok(e instanceof Refused && /format version/.test(e.message), `version ${JSON.stringify(version)}, bestEffort ${bestEffort}: ${e?.message ?? 'not refused'}`)
        }
      }
    },
  },
  {
    name: 'best effort on a drawing that needs nothing gives the same output and no warnings',
    run() {
      for (const name of ['house', 'studio']) {
        const plain = toOfp(sample(name))
        const best = toOfp(sample(name), { bestEffort: true })
        equal(best.warnings, [], `${name}: warnings`)
        equal([best.ofp, best.losses, best.entries], [plain.ofp, plain.losses, plain.entries], `${name}: output`)
      }
    },
  },
  {
    name: 'best effort: a level height, slab or page wall height that is not a number is left out as changed, and the output passes',
    async run() {
      // house on two levels, the second with the given height and slab
      const twoLevels = (height, slab) => {
        const doc = { ...clone(sample('house')), version: 19 }
        const page = pageOf(doc)
        for (const n of Object.values(doc.nodes)) if (n.parent === page.id) n.parent = 'l1'
        doc.nodes.l1 = { id: 'l1', type: 'level', parent: page.id, order: 'a0', height: 2700 }
        doc.nodes.l2 = { id: 'l2', type: 'level', parent: page.id, order: 'a1', height, slab }
        return doc
      }
      const cases = [
        ['an object slab', twoLevels(2700, { thickness: 200, openings: [] }), 'level slab', [2.7, 2.7]],
        ['a string slab', twoLevels(2700, '200'), 'level slab', [2.7, 2.7]],
        ['a string height', twoLevels('2700', 200), 'level height', [2.9, undefined]],
      ]
      for (const [label, doc, what, [elevation, height]] of cases) {
        const r = toOfp(doc, { bestEffort: true })
        const l2 = r.ofp.levels.find((l) => l.id === 'l2')
        equal([l2.elevation, l2.height], [elevation, height], `${label}: level 2`)
        equal(r.entries.filter((e) => e.elementId === 'l2' && e.kind !== 'appOnly').map((e) => [e.kind, e.text]), [['changed', `a ${what} that is not a number of millimetres: left out`]], `${label}: entry`)
        await passesChecks(r, label)
      }
      const doc = clone(sample('house'))
      pageOf(doc).wallHeight = 'tall'
      const r = toOfp(doc, { bestEffort: true })
      equal(r.ofp.levels[0].height, undefined, 'page wall height')
      ok(r.entries.some((e) => e.elementId === pageOf(doc).id && e.kind === 'changed' && /wall height that is not a number/.test(e.text)), 'page wall height entry')
      await passesChecks(r, 'page wall height')
    },
  },
]
