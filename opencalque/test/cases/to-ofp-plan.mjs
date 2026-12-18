import { checkOfp } from '../../src/checks.mjs'
import { KINDS } from '../../src/tables.mjs'
import { Refused, toOfp } from '../../src/to-ofp.mjs'
import { migrationNeeded } from '../../src/adapter.mjs'
import { clone, equal, near, nearPoint, ok, sample, SAMPLE_NAMES, spec } from '../lib.mjs'

const byId = (list, id) => list?.find((e) => e.id === id)

// Values worked out by hand from `studio` before the converter was written.
// Provisional: not checked in OpenCalque.
const STUDIO_WALLS = {
  n_5ksn9ca0bo: [[0, 0], [6, 0], 0.1, 0.1],
  n_8dc2rae34u: [[6, 0], [6, -4], 0.1, 0.1],
  n_9oup8lac4p: [[6, -4], [0, -4], 0.1, 0.1],
  n_hxp0is7vcx: [[0, -4], [0, 0], 0.1, 0.1],
  n_x1ugiz22rm: [[3.6, 0], [3.6, -4], 0.05, 0.05],
}

function refuses(doc, pattern) {
  try {
    toOfp(doc)
  } catch (e) {
    ok(e instanceof Refused, `refused with the wrong error: ${e.message}`)
    ok(pattern.test(e.message), `refused, but not for ${pattern}: ${e.message}`)
    return
  }
  throw new Error(`not refused (expected ${pattern})`)
}

const first = (doc, test) => Object.values(doc.nodes).find(test)
const page = (doc) => first(doc, (n) => n.type === 'page').id

// Each trigger of the version gate, set on a copy of a sample that does not
// trip it.
const TRIGGERS = [
  ['format 1: an instance with a style', 'studio', (d) => { first(d, (n) => n.type === 'instance').style = { stroke: '#000000' } }, /format 1 and places a component with a style/],
  ['format 1: a component child on a layer', 'studio', (d) => { first(d, (n) => n.parent === 'table').layer = 'furniture' }, /format 1 and has something inside a component on a layer/],
  ['wall types on the document', 'house', (d) => { d.wallTypes = {} }, /wall types/],
  ['a wall with a wall type', 'house', (d) => { first(d, (n) => n.type === 'wall').wallType = 'brick' }, /wall types/],
  ['a wall with overrides', 'house', (d) => { first(d, (n) => n.type === 'wall').overrides = ['thickness'] }, /wall types/],
  ['format 4: a desk', 'house', (d) => { d.version = 4 }, /format 4 and has a desk/],
  ['format 9: a default material', 'studio', (d) => { d.version = 9; d.materials = { default: { id: 'default', name: 'Default' } } }, /"default" material/],
  ['format 10: a tag', 'studio', (d) => { d.version = 10; first(d, (n) => n.kind === 'arch.door').tag = true }, /door or window tags/],
  ['format 13: a former sink', 'studio', (d) => { d.version = 13; d.nodes.sink = { id: 'sink', type: 'parametric', parent: page(d), order: 'a0V', kind: 'arch.sink', props: {}, x: 0, y: 0 } }, /sinks, hobs or dishwashers/],
  ['format 19', 'house', (d) => { d.version = 19 }, /newer than 18/],
  ['no version', 'house', (d) => { delete d.version }, /not one OpenCalque writes/],
]

export default [
  {
    name: 'the four samples pass the version gate',
    run() {
      for (const name of SAMPLE_NAMES) equal(migrationNeeded(sample(name)), null, `${name} gate`)
    },
  },
  ...TRIGGERS.map(([what, base, doctor, pattern]) => ({
    name: `the version gate refuses ${what}`,
    run() {
      const doc = clone(sample(base))
      doctor(doc)
      refuses(doc, pattern)
    },
  })),
  {
    name: "the four samples' outputs pass checkOfp",
    async run() {
      const s = await spec()
      for (const name of SAMPLE_NAMES) {
        const { ofp } = toOfp(sample(name))
        equal(checkOfp(ofp, s).errors, [], `${name} output`)
      }
    },
  },
  {
    name: 'every opening in each sample finds a host wall',
    run() {
      for (const name of SAMPLE_NAMES) {
        const doc = sample(name)
        const openings = Object.values(doc.nodes).filter((n) => n.type === 'parametric' && KINDS[n.kind]?.role === 'opening')
        const { ofp, losses } = toOfp(doc)
        const unhosted = openings.filter((o) => !byId(ofp.openings, o.id)).map((o) => o.id)
        equal(unhosted, [], `${name}: openings with no host`)
        equal(ofp.openings.length, openings.length, `${name}: openings in and out`)
        ok(!losses.some((l) => /in no wall/.test(l)), `${name}: no opening reported unhosted`)
      }
    },
  },
  {
    name: 'studio against its hand conversion (provisional values): walls',
    run() {
      const { ofp } = toOfp(sample('studio'))
      equal(ofp.walls.length, 5, 'five walls')
      for (const [id, [start, end, left, right]] of Object.entries(STUDIO_WALLS)) {
        const w = byId(ofp.walls, id)
        ok(w, `wall ${id}`)
        equal([w.start, w.end, w.leftWidth, w.rightWidth], [start, end, left, right], `wall ${id}`)
      }
    },
  },
  {
    name: 'studio against its hand conversion (provisional values): openings and stair',
    run() {
      const { ofp } = toOfp(sample('studio'))
      const entrance = byId(ofp.openings, 'n_4s72dzid39')
      equal([entrance.wall, entrance.kind, entrance.swingSide], ['n_9oup8lac4p', 'door', 'right'], 'entrance')
      near(entrance.position, 4.55, 1e-4, 'entrance position')
      near(entrance.width, 0.9, 1e-4, 'entrance width')
      const window = byId(ofp.openings, 'n_s79e8fbmd4')
      equal([window.wall, window.kind, window.leaves], ['n_5ksn9ca0bo', 'window', 3], 'window')
      near(window.position, 1.95, 1e-4, 'window position')
      const stair = byId(ofp.stairs, 'n_7ylt3fdizh')
      nearPoint(stair.start, [4.25, -3.7], 1e-4, 'stair start')
      equal(stair.direction, 0, 'stair direction')
      const flights = stair.segments.filter((s) => s.type === 'flight')
      equal(flights.map((f) => f.risers), [9, 9], 'two flights of 9 risers')
      equal(stair.segments.map((s) => s.type), ['flight', 'landing', 'landing', 'flight'], 'U stair segments')
    },
  },
  {
    name: 'walls drawn by a face keep their faces where they were',
    run() {
      const doc = clone(sample('studio'))
      const wall = doc.nodes.n_5ksn9ca0bo
      wall.justify = 'left'
      const { ofp } = toOfp(doc)
      const w = byId(ofp.walls, 'n_5ksn9ca0bo')
      equal([w.leftWidth, w.rightWidth], [0, 0.2], 'justify left: the line is the left face, the thickness on the right')
      wall.justify = 'right'
      const w2 = byId(toOfp(doc).ofp.walls, 'n_5ksn9ca0bo')
      equal([w2.leftWidth, w2.rightWidth], [0.2, 0], 'justify right')
    },
  },
  {
    // OFP joins only walls a connection names (spec section 14.5); OpenCalque
    // joins every pair of meeting ends, and an end on another wall's side.
    name: 'walls that meet are connected: corners where ends meet, T where an end meets a side',
    run() {
      const { ofp } = toOfp(sample('studio'))
      const joins = ofp.walls.flatMap((w) => (w.connections ?? []).map((c) => [w.id, c.at, c.to, c.toEnd ?? 'T']))
      equal(joins.sort(), [
        ['n_5ksn9ca0bo', 'end', 'n_8dc2rae34u', 'start'],
        ['n_5ksn9ca0bo', 'start', 'n_hxp0is7vcx', 'end'],
        ['n_8dc2rae34u', 'end', 'n_9oup8lac4p', 'start'],
        ['n_9oup8lac4p', 'end', 'n_hxp0is7vcx', 'start'],
        ['n_x1ugiz22rm', 'end', 'n_9oup8lac4p', 'T'],
        ['n_x1ugiz22rm', 'start', 'n_5ksn9ca0bo', 'T'],
      ].sort(), 'studio connections')
      const doc = clone(sample('studio'))
      doc.nodes.n_5ksn9ca0bo.joins = { b: 'free' }
      const free = toOfp(doc).ofp.walls.flatMap((w) => (w.connections ?? []).map((c) => `${w.id} ${c.at} ${c.to}`))
      ok(!free.includes('n_5ksn9ca0bo end n_8dc2rae34u'), 'an end OpenCalque marks free is not joined')
    },
  },
]
