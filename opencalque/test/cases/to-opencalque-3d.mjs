// OFP → OpenCalque: what OpenCalque raises in 3D from what the converter
// writes (heights, stairs, floors, the objects it draws for an item), and how
// the losses read. The plans here are small; each case says which OpenCalque
// reading it rests on.

import { checkOpenCalque } from '../../src/checks.mjs'
import { assemble, rectanglesOf, toOpenCalque } from '../../src/to-opencalque.mjs'
import { toOfp } from '../../src/to-ofp.mjs'
import { equal, example, exampleNames, near, ok, spec } from '../lib.mjs'

const plan = (parts) => ({ openfloorplan: '0.0.1', ...parts })
const written = (ofp) => {
  const lists = toOpenCalque(ofp)
  return { lists, doc: assemble(lists, 'doc_test'), node: (id) => lists.nodes.find((n) => n.id === id) }
}
const passes = async (doc, what) => equal(checkOpenCalque(doc, await spec()).errors, [], `${what}: output passes`)
// A 6 m by 4 m room, its walls clockwise along their inner faces (spec
// section 14.1), on the level given.
const box = (level, height) => [
  [[0, 0], [0, 4]], [[0, 4], [6, 4]], [[6, 4], [6, 0]], [[6, 0], [0, 0]],
].map(([start, end], k) => ({ id: `${level ?? 'w'}-${k}`, ...(level ? { level } : {}), start, end, leftWidth: 0.3, rightWidth: 0, ...(height ? { height } : {}) }))
const area = (rings) => rings.reduce((sum, r) => sum + Math.abs((r[2][0] - r[0][0]) * (r[2][1] - r[0][1])), 0)

export default [
  {
    // OpenCalque's table draws max(1, floor(seats / 2)) chairs on each long
    // side whatever its seats (warehouse furniture.json, furn.table).
    name: "a table with the plan's chairs where OpenCalque's table draws its own: the table draws them, and they are reported as changed, not lost",
    async run() {
      const chair = (id, x, y, rotation) => ({ id, type: 'diningChair', position: [x, y], width: 0.45, depth: 0.5, ...(rotation ? { rotation } : {}) })
      const ofp = plan({
        items: [
          { id: 't', type: 'diningTable', position: [3.7, 5.7], width: 1.4, depth: 0.8 },
          chair('c1', 3.35, 6.3), chair('c2', 4.05, 6.3), chair('c3', 3.35, 5.1, 180), chair('c4', 4.05, 5.1, 180),
          chair('far', 0, 0),
        ],
      })
      const { lists, doc, node } = written(ofp)
      equal(node('t').props.seats, 4, 'the table draws four chairs')
      equal(['c1', 'c2', 'c3', 'c4', 'far'].map((id) => !!node(id)), [false, false, false, false, true], 'which chairs are written')
      for (const id of ['c1', 'c2', 'c3', 'c4']) equal(lists.entries.filter((e) => e.elementId === id).map((e) => e.kind), ['changed'], `${id}: entry`)
      ok(lists.losses.some((l) => /^c1: a dining chair at the table "t": OpenCalque's table always draws its own chairs/.test(l)), lists.losses.join('\n'))
      await passes(doc, 'table')

      // Never both: chairs spaced otherwise, tucked under the table's edge, from
      // another tool, or on one side only are drawn by the table all the same,
      // and a chair at its end, where it draws none, stays.
      const table = { id: 't', type: 'diningTable', position: [3.7, 5.7], width: 1.6, depth: 0.9 }
      const spaced = written(plan({ items: [{ ...table, vendor: 'gridsnap', catalogId: 'dining-table' }, ...[chair('c1', 3.4, 6.1), chair('c2', 4, 6.1), chair('c3', 3.4, 5.3, 180), chair('c4', 4, 5.3, 180), chair('end', 4.6, 5.7, 90)].map((c) => ({ ...c, vendor: 'gridsnap', catalogId: 'chair' }))] }))
      equal([spaced.node('t').props.seats, ...['c1', 'c2', 'c3', 'c4', 'end'].map((id) => !!spaced.node(id))], [4, false, false, false, false, true], 'chairs another tool spaced its own way')
      const odd = written(plan({ items: [table, chair('c1', 3.2, 6.3), chair('c2', 3.7, 6.3), chair('c3', 4.2, 6.3)] }))
      equal([odd.node('t').props.seats, ...['c1', 'c2', 'c3'].map((id) => !!odd.node(id))], [6, false, false, false], 'three chairs on one side')
      ok(odd.lists.losses.some((l) => /^t: OpenCalque's table draws as many chairs on each long side: 6 in all, where the plan has 3/.test(l)), odd.lists.losses.join('\n'))
      // A chair the table has no room for is not drawn at all, so it is lost.
      const full = written(plan({ items: [{ ...table, width: 1 }, chair('c1', 3.3, 6.3), chair('c2', 3.7, 6.3), chair('c3', 4.1, 6.3)] }))
      equal([full.node('t').props.seats, ...['c1', 'c2', 'c3'].map((id) => full.lists.entries.filter((e) => e.elementId === id).map((e) => e.kind).join())], [4, 'changed', 'changed', 'lost'], 'three chairs where two fit')
    },
  },
  {
    // A base unit's worktop is its top, `height` from the floor; a hob's glass
    // sits on it (ext-architecture kitchen.ts, baseUnit, solids).
    // A unit with nothing under its worktop has no body (kitchen.ts,
    // worktopAlone), and a sink's bowls are cut in its body (sinkSolids): a hob
    // needs none, a sink does.
    name: 'a hob set in a worktop is a unit with nothing under its worktop; a sink is a whole unit, as deep as the cabinet run it stands in, which is cut round it',
    async run() {
      const ofp = plan({
        items: [
          { id: 'units', type: 'kitchenCabinet', position: [1, 0.3], width: 2, depth: 0.6, height: 0.87 },
          { id: 'hob', type: 'stovetop', position: [0.5, 0.3], width: 0.6, depth: 0.52, height: 0.02, elevation: 0.9 },
          { id: 'sink', type: 'kitchenSink', position: [1.5, 0.3], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7 },
          { id: 'cooker', type: 'stovetop', position: [3, 0.3], width: 0.6, depth: 0.6, height: 0.9 },
        ],
      })
      const { doc, node, lists } = written(ofp)
      equal([node('hob').props, node('hob').z], [{ top: 'Hob', fronts: 'None', width: 600, depth: 520, height: 900, hobWidth: 600 }, undefined], 'hob')
      equal([node('sink').props, node('sink').z], [{ top: 'Sink', width: 800, depth: 600, height: 900, sinkWidth: 800 }, undefined], 'sink: doors under it, as deep as the run')
      // The run, 2 m from x 0 to 2 in OFP: the sink takes 1.1 to 1.9, its back on the run's.
      equal([node('sink').x, node('sink').y], [1100, -600], 'the sink unit stands in the run, its back on the run\'s back')
      equal([['units', node('units')], ['units-2', node('units-2')]].map(([id, n]) => [id, n.props.width, n.x, n.y]), [['units', 1100, 0, -600], ['units-2', 100, 1900, -600]], 'the run either side of it')
      ok(lists.losses.some((l) => l.startsWith('units: the kitchen cabinet run is cut round the sink unit "sink", which is a whole unit of its own, so it is drawn as 2 units beside it; converted back to OFP, the run comes back as 2 cabinets')), lists.losses.join('\n'))
      const across = written(plan({ items: [ofp.items[0], { ...ofp.items[2], rotation: 30 }] }))
      equal([across.node('sink').props.fronts, across.node('units').props.width, across.node('units-2')], ['None', 2000, undefined], 'a sink turned across the run: as before, and the run whole')
      ok(across.lists.losses.some((l) => l.startsWith('sink: a kitchen sink turned across the kitchen cabinet run "units"')), across.lists.losses.join('\n'))
      equal([node('cooker').props, node('cooker').z], [{ top: 'Hob', width: 600, depth: 600, height: 900 }, undefined], 'a hob on the floor is a whole unit')
      await passes(doc, 'kitchen')
    },
  },
  {
    // OpenCalque's washbasin has its counter's top 850 mm over the floor
    // whatever its size, and z raises the whole of it (ext-architecture
    // bathroom.ts, washbasinSolids; core massing.ts, raiseObject).
    name: "a basin: OpenCalque's washbasin, raised only as far as the plan's top is above its own",
    async run() {
      const basin = (id, elevation, height) => ({ id, type: 'basin', position: [1, 1], width: 0.5, depth: 0.4, elevation, height })
      const { lists, doc, node } = written(plan({ items: [basin('b1', 0.7, 0.15), basin('b2', 1, 0.15), basin('b3', 0.5, 0.2)] }))
      equal(['b1', 'b2', 'b3'].map((id) => node(id).z), [undefined, 300, undefined], 'z')
      ok(lists.losses.some((l) => l.startsWith("b3: a basin whose top is 0.7 m above the floor: drawn at OpenCalque's washbasin height, its top at 0.85 m")), lists.losses.join('\n'))
      ok(!lists.losses.some((l) => /^b[12]:/.test(l)), 'b1 and b2 are not reported')
      await passes(doc, 'basins')
    },
  },
  {
    name: 'a tall kitchen cabinet is a tall unit, with an oven inside it built in at its height',
    async run() {
      const ofp = plan({
        items: [
          { id: 'tower', type: 'kitchenCabinet', position: [7.2, 0.3], width: 0.6, depth: 0.6, height: 2.2, rotation: 180 },
          { id: 'oven', type: 'oven', position: [7.2, 0.3], width: 0.6, depth: 0.6, height: 0.6, elevation: 0.8, rotation: 180 },
          { id: 'plain', type: 'kitchenCabinet', position: [9, 0.3], width: 0.6, depth: 0.6, height: 2.1 },
        ],
      })
      const { lists, doc, node } = written(ofp)
      equal(node('tower').kind, 'arch.tallunit', 'kind')
      equal(node('tower').props, { width: 600, depth: 600, height: 2200, contents: 'Oven', sections: [{ type: 'Door', height: 700 }, { type: 'Oven', height: 600 }, { type: 'Door', height: 0 }] }, 'its sections: from its 100 mm plinth up, the oven at 0.8 m')
      equal(node('oven'), undefined, 'the oven is not an object of its own')
      equal(lists.entries.filter((e) => e.elementId === 'oven').map((e) => e.kind), ['changed'], 'oven entry')
      equal([node('plain').kind, node('plain').props.contents, node('plain').props.sections], ['arch.tallunit', 'Doors', undefined], 'a tall cabinet with nothing in it')
      await passes(doc, 'tall units')
    },
  },
  {
    // Checked against OpenCalque's kinds: kitchen.ts (arch.washer, arch.dryer,
    // arch.hood, arch.wallcabinet), bedroom.ts (arch.chest, arch.sideboard),
    // furniture.ts (arch.chair.high), bathroom.ts (arch.showertray) and the
    // warehouse's furniture.json (furn.tv, furn.shelf).
    name: 'item types with an OpenCalque object of their own, or a near one, are drawn as it',
    async run() {
      const kinds = {
        washingMachine: 'arch.washer', tumbleDryer: 'arch.dryer', extractorHood: 'arch.hood', wallCabinet: 'arch.wallcabinet',
        chestOfDrawers: 'arch.chest', sideboard: 'arch.sideboard', tvUnit: 'arch.sideboard', barStool: 'arch.chair.high', tv: 'furn.tv',
        shower: 'arch.showertray', bookcase: 'furn.shelf', cupboard: 'arch.wardrobe', kitchenIsland: 'arch.baseunit', gardenTable: 'furn.table',
      }
      const items = Object.keys(kinds).map((type, k) => ({ id: `i${k}`, type, position: [k * 2, 0], width: 0.6, depth: 0.5, height: 0.75, ...(type === 'extractorHood' || type === 'tv' ? { elevation: 1.5 } : {}) }))
      const { lists, doc, node } = written(plan({ items }))
      equal(items.map((i) => node(i.id).kind), Object.values(kinds), 'kinds')
      equal([node('i2').z, node('i8').z], [1500, 1500], 'the hood and the television at the height of their undersides')
      equal([node('i7').props.height, node('i7').props.back], ['Bar', false], 'a bar stool: a high chair with no back, at bar height')
      ok(!lists.losses.some((l) => /drawn as a plain rectangle/.test(l)), lists.losses.join('\n'))
      await passes(doc, 'kinds')
    },
  },
  {
    // A flight's z raises it whole (core massing.ts, raiseObject); a slab's
    // top is `height` over its level's floor (document schema, "slab").
    name: 'a staircase in flights: each raised to where the flights before it reach, its landings slabs at their heights',
    async run() {
      const stair = { id: 's', start: [8.15, 3.3], direction: 90, width: 1, rise: 2.9, segments: [
        { type: 'flight', risers: 3, length: 0.45 }, { type: 'landing', turn: 'right' }, { type: 'flight', risers: 9, length: 1.8 },
        { type: 'landing', turn: 'right' }, { type: 'flight', risers: 4, length: 0.675 }] }
      const { lists, doc } = written(plan({ stairs: [stair] }))
      const flights = lists.nodes.filter((n) => n.kind === 'arch.stair')
      const riser = 2900 / 16
      equal(flights.map((n) => n.z ?? 0), [0, 543.8, 2175], 'each flight starts where the ones before it reach')
      equal(flights.map((n) => n.props.height), [543.8, 1631.3, 725], 'and rises as far as its risers')
      ok(flights.every((n) => n.props.structure === 'Slab'), 'on sloping slabs')
      const landings = lists.nodes.filter((n) => n.type === 'slab')
      equal(landings.map((n) => n.height), [543.8, 2175], 'landings at the height of the risers before them')
      near(landings[1].height, 12 * riser, 0.1, 'the second landing')
      equal(landings[0].points, [{ x: 8600, y: -3800 }, { x: 8600, y: -2800 }, { x: 9600, y: -2800 }, { x: 9600, y: -3800 }], 'the first landing: a square as wide as the stair, beyond the first flight')
      await passes(doc, 'stair')

      // On a level with a floor of its own, a slab would cut it: no landings.
      const upper = written(plan({
        levels: [{ id: 'g', elevation: 0, height: 2.5 }, { id: 'u', elevation: 2.8, height: 2.5 }],
        stairs: [{ ...stair, from: 'u' }],
      }))
      equal(upper.lists.nodes.filter((n) => n.type === 'slab').length, 0, 'no landing slabs on a level with a slab')
      ok(upper.lists.losses.some((l) => /^s: .*its landings are left out, as a slab drawn on a level with a floor of its own would cut a hole in that floor/.test(l)), upper.lists.losses.join('\n'))
    },
  },
  {
    name: 'a worktop is cut round the hob and sink units set in it, which have worktops of their own; where it cannot be, it is drawn whole and that is said',
    async run() {
      const ofp = (rotation) => plan({
        worktops: [{ id: 'top', polygon: { outer: [[0, 0], [3, 0], [3, 0.62], [0, 0.62]] } }],
        items: [
          { id: 'units', type: 'kitchenCabinet', position: [1.5, 0.3], width: 3, depth: 0.6, height: 0.87 },
          { id: 'sink', type: 'kitchenSink', position: [0.8, 0.31], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7, rotation },
          { id: 'hob', type: 'stovetop', position: [2.2, 0.31], width: 0.6, depth: 0.52, height: 0.02, elevation: 0.9 },
        ],
      })
      const { lists, doc } = written(ofp(0))
      const tops = lists.nodes.filter((n) => n.kind === 'arch.worktop')
      near(tops.reduce((sum, n) => sum + n.props.width * n.props.depth, 0), 3000 * 620 - 800 * 600 - 600 * 520, 1, 'the worktop less the sink unit (as deep as the run) and the hob')
      ok(tops.every((n) => n.props.height === 900), 'all at the worktop height')
      ok(lists.losses.some((l) => l.startsWith('top: the worktop is cut round the sink unit "sink" and the hob unit "hob", which have worktops of their own')), lists.losses.join('\n'))
      await passes(doc, 'cut worktop')

      const turned = written(ofp(30))
      equal(turned.lists.nodes.filter((n) => n.kind === 'arch.worktop').length, 1, 'a sink turned across the worktop: the worktop is whole')
      ok(turned.lists.losses.some((l) => l.startsWith('top: the worktop could not be cut round the sink unit "sink" and the hob unit "hob"') && l.includes("the sink's bowls")), turned.lists.losses.join('\n'))
    },
  },
  {
    name: "a sink standing on the floor under a worktop, across two cabinets, on their joint or in a gap has its bowl clear, at its own size, whoever made the plan",
    async run() {
      const cab = (id, x, more) => ({ id, type: 'kitchenCabinet', position: [x, 0.3], width: 1, depth: 0.6, height: 0.87, ...more })
      const sink = (x, more) => ({ id: 'sink', type: 'kitchenSink', position: [x, 0.3], width: 0.8, depth: 0.6, height: 0.2, elevation: 0.7, ...more })
      const floor = { height: 0.87, elevation: undefined, vendor: 'gridsnap', catalogId: 'sink' }
      const cases = {
        'on the floor, between units': [[cab('a', 0.6, { vendor: 'gridsnap', catalogId: 'kitchen-counter' }), cab('b', 2.4), sink(1.5, floor)], 1.5],
        'on the floor, in a run': [[cab('a', 1.5, { width: 3 }), sink(1.5, floor)], 1.5],
        'across two': [[cab('a', 1), cab('b', 2), sink(1.6)], 1.6],
        'on the joint': [[cab('a', 1), cab('b', 2), sink(1.5)], 1.5],
        'two turned opposite ways': [[cab('a', 1), cab('b', 2, { rotation: 180 }), sink(1.6)], 1.6],
      }
      for (const [name, [items, at]] of Object.entries(cases)) {
        const { doc, lists, node } = written(plan({ worktops: [{ id: 'top', polygon: { outer: [[0, 0], [3, 0], [3, 0.6], [0, 0.6]] } }], items }))
        const span = (n) => { const x = [0, n.props.width].map((v) => n.x + v * Math.cos(((n.rotation ?? 0) * Math.PI) / 180)); return [Math.round(Math.min(...x)), Math.round(Math.max(...x))] }
        equal([span(node('sink')), node('sink').props.height, node('sink').props.top, node('sink').props.fronts], [[at * 1000 - 400, at * 1000 + 400], 900, 'Sink', undefined], `${name}: the sink`)
        for (const n of lists.nodes.filter((o) => o.kind === 'arch.baseunit' && o.id !== 'sink')) {
          const [p, q] = [span(n), span(node('sink'))]
          ok(p[1] <= q[0] + 1 || p[0] >= q[1] - 1, `${name}: ${n.id} at ${p} stands in the sink at ${q}`)
        }
        const tops = lists.nodes.filter((n) => n.kind === 'arch.worktop')
        near(tops.reduce((sum, n) => sum + n.props.width * n.props.depth, 0), 3000 * 600 - 800 * 600, 1, `${name}: the worktop less the sink`)
        await passes(doc, name)
      }
    },
  },
  {
    name: 'a worktop the size of its sink goes; one ending at the sink, or two meeting there, are cut; a rim at the underside, a plinth or no height makes no difference',
    async run() {
      const sink = (more) => ({ id: 'sink', type: 'kitchenSink', position: [1.5, 0.3], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7, ...more })
      const run = (more) => ({ id: 'run', type: 'kitchenCabinet', position: [1.5, 0.3], width: 3, depth: 0.6, height: 0.87, ...more })
      const top = (id, x0, x1) => ({ id, polygon: { outer: [[x0, 0], [x1, 0], [x1, 0.6], [x0, 0.6]] } })
      const tops = (lists) => lists.nodes.filter((n) => n.kind === 'arch.worktop').reduce((sum, n) => sum + n.props.width * n.props.depth, 0)
      const own = written(plan({ items: [sink({ width: 0.6, depth: 0.6, elevation: undefined, height: 0.87 })], worktops: [top('t', 1.2, 1.8)] }))
      equal([tops(own.lists), own.lists.losses.some((l) => /^t: the worktop is no bigger than the sink unit "sink"/.test(l))], [0, true], 'a worktop the size of its sink')
      const cases = {
        'two worktops meeting at the sink': [[run(), sink()], [top('t', 0, 1.5), top('u', 1.5, 3)]],
        'a rim at the underside': [[run(), sink({ height: 0.17 })], [top('t', 0, 3)]],
        'no height given': [[run(), sink({ height: undefined })], [top('t', 0, 3)]],
        'a plinth': [[run({ elevation: 0.1, height: 0.77 }), sink()], [top('t', 0, 3)]],
      }
      for (const [name, [items, worktops]] of Object.entries(cases)) {
        const { doc, lists, node } = written(plan({ items, worktops }))
        near(tops(lists), 3000 * 600 - 800 * 600, 1, `${name}: the worktop`)
        equal([node('sink').props.height, node('run').props.width], [900, 1100], `${name}: the sink and the run`)
        await passes(doc, name)
      }
    },
  },
  {
    name: "chairs tucked under a table's ends stay; a table deeper than it is wide has its chairs along its long sides; chairs it has no room for are said to be left out",
    async run() {
      const chair = (id, x, y, rotation) => ({ id, type: 'diningChair', position: [x, y], width: 0.45, depth: 0.5, rotation })
      const long = [chair('a', -0.4, 0.5, 0), chair('b', 0.4, 0.5, 0), chair('c', -0.4, -0.5, 180), chair('d', 0.4, -0.5, 180), chair('e1', -0.7, 0, 270), chair('e2', 0.7, 0, 90)]
      const table = { id: 't', type: 'diningTable', position: [0, 0], width: 1.6, depth: 0.9 }
      const chairs = (r) => r.lists.nodes.filter((n) => n.kind === 'arch.chair').map((n) => n.id).sort()
      const ends = written(plan({ items: [table, ...long] }))
      equal([ends.node('t').props.seats, chairs(ends)], [4, ['e1', 'e2']], 'end chairs')
      const deep = written(plan({ items: [{ ...table, width: 0.9, depth: 1.6 }, ...long.map((c) => ({ ...c, position: [c.position[1], -c.position[0]], rotation: (c.rotation + 90) % 360 }))] }))
      equal([deep.node('t').props.length, deep.node('t').props.width, deep.node('t').props.seats, chairs(deep)], [1600, 900, 4, ['e1', 'e2']], 'a deep table')
      const many = written(plan({ items: [table, ...[-0.6, -0.2, 0.2, 0.6].flatMap((x, k) => [chair(`n${k}`, x, 0.6, 0), chair(`s${k}`, x, -0.6, 180)])] }))
      equal([many.node('t').props.seats, many.lists.losses.filter((l) => /has room for 3 on this side, so this one is left out/.test(l)).length], [6, 2], 'eight chairs')
      await passes(deep.doc, 'deep table')
    },
  },
  {
    name: 'an outline made of rectangles is cut into the fewest it can be; any other is not',
    run() {
      const l = rectanglesOf([[0, 6.64], [0.6, 6.64], [0.6, 8], [2.6, 8], [2.6, 8.6], [0, 8.6]])
      equal(l.length, 2, 'an L: two rectangles')
      near(area(l), 0.6 * 1.36 + 2.6 * 0.6, 1e-9, 'covering it')
      const ring = rectanglesOf([[0, 0], [6.5, 0], [6.5, 10], [0, 10]], [[[0, 4.6], [6.5, 4.6], [6.5, 10], [0, 10]]])
      equal(ring, [[[0, 0], [6.5, 0], [6.5, 4.6], [0, 4.6]]], 'a rectangle less a hole along one end')
      const turn = ([x, y]) => [(x - y) / Math.SQRT2, (x + y) / Math.SQRT2]
      const turned = rectanglesOf([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]].map(turn))
      equal(turned?.length, 2, 'an L turned 45°')
      near(area(turned.map((r) => r.map(([x, y]) => [(x + y) / Math.SQRT2, (y - x) / Math.SQRT2]))), 3, 1e-4, 'covering it')
      equal(rectanglesOf([[0, 0], [2, 0], [1, 1]]), null, 'a triangle')
      equal(rectanglesOf([[0, 0], [2, 0], [2, 2], [0, 2]], [[[0.5, 0.5], [1, 0.6], [0.5, 1]]]), null, 'a hole of another shape')
    },
  },
  {
    name: 'an L-shaped worktop is drawn as rectangles side by side; an L-shaped floor opening as one floor opening of its outline',
    async run() {
      const { lists, doc } = written(plan({
        levels: [{ id: 'g', elevation: 0, height: 2.6 }, { id: 'f', elevation: 2.9, height: 2.5 }],
        worktops: [{ id: 'top', level: 'g', polygon: { outer: [[0, 6.64], [0.6, 6.64], [0.6, 8], [2.6, 8], [2.6, 8.6], [0, 8.6]] } }],
        floorOpenings: [{ id: 'well', level: 'f', polygon: { outer: [[7.925, 0], [9.6, 0], [9.6, 2.8], [8.6, 2.8], [8.6, 1], [7.925, 1]] } }],
      }))
      equal(lists.nodes.filter((n) => n.kind === 'arch.worktop').map((n) => [n.id, n.props.width * n.props.depth]), [['top', 1360 * 600], ['top-2', 600 * 2600]], 'worktops')
      equal(lists.nodes.filter((n) => n.type === 'slab').map((n) => [n.id, n.hole, n.points.length, n.parent]), [['well', true, 6, 'f']], 'the floor opening: a slab that is a hole, its outline as it is')
      const back = toOfp(doc).ofp.floorOpenings
      equal(back.map((f) => [f.id, f.level, f.polygon.outer]), [['well', 'f', [[7.925, 0], [9.6, 0], [9.6, 2.8], [8.6, 2.8], [8.6, 1], [7.925, 1]]]], 'back: the same floor opening')
      ok(lists.losses.some((l) => l.startsWith("top: a worktop that is not a rectangle: OpenCalque's worktops are rectangles, so it is drawn as 2 of them side by side")), lists.losses.join('\n'))
      await passes(doc, 'outlines')
    },
  },
  {
    name: 'a worktop turned on the plan is drawn as rectangles however its corners are rounded; one with an angled edge is an outline',
    async run() {
      const turned = (ring, turn, places) => {
        const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)]
        return ring.map(([x, y]) => [x * c - y * s + 1.2345, x * s + y * c].map((v) => Number(v.toFixed(places))))
      }
      const drawn = (outer, items = []) => written(plan({ items, worktops: [{ id: 'top', polygon: { outer } }] }))
      const tops = ({ lists }) => lists.nodes.filter((n) => n.kind === 'arch.worktop')
      // Each piece's corners, in the plan's own coordinates.
      const corners = (n) => {
        const [c, s] = [Math.cos(((n.rotation ?? 0) * Math.PI) / 180), Math.sin(((n.rotation ?? 0) * Math.PI) / 180)]
        return [[0, 0], [n.props.width, 0], [n.props.width, n.props.depth], [0, n.props.depth]].map(([x, y]) => [(n.x + x * c - y * s) / 1000, -(n.y + x * s + y * c) / 1000])
      }
      // How far the outline's corners are from the nearest corner of a piece.
      const off = (outer, nodes) => Math.max(...outer.map(([x, y]) => Math.min(...nodes.flatMap(corners).map(([u, v]) => Math.hypot(x - u, y - v)))))
      const shapes = {
        rectangle: [[0, 0], [2, 0], [2, 0.6], [0, 0.6]],
        'rectangle from its short end': [[2, 0], [2, 0.6], [0, 0.6], [0, 0]],
        L: [[0, 0], [3, 0], [3, 0.6], [0.6, 0.6], [0.6, 2], [0, 2]],
      }
      for (const [name, ring] of Object.entries(shapes)) for (const turn of [0, 17, 30, 45, 200]) for (const places of [2, 3, 4, 6, 12]) {
        const outer = turned(ring, turn, places)
        const made = drawn(outer)
        const what = `${name} turned ${turn} degrees, ${places} decimals`
        if (name === 'L' && places === 2 && !tops(made).length) continue // may be too far out to tell
        equal(tops(made).length, name === 'L' ? 2 : 1, what)
        // The L's inner corner is on an edge of a piece, not at a corner of one.
        const at = off(outer.filter((_, k) => name !== 'L' || k !== 3), tops(made))
        ok(at < (places === 2 ? 0.02 : 0.003), `${what}: a corner ${at} m out`)
        if (places === 6) await passes(made.doc, what)
      }
      // Cut round a sink: a piece either side, all turned alike, and no slivers.
      for (const turn of [17, 30, 45]) for (const places of [3, 6, 12]) {
        const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)]
        const position = [1.2 * c - 0.3 * s + 1.2345, 1.2 * s + 0.3 * c]
        const made = drawn(turned([[0, 0], [2.4, 0], [2.4, 0.6], [0, 0.6]], turn, places), [
          { id: 'units', type: 'kitchenCabinet', position, width: 2.4, depth: 0.6, height: 0.87, rotation: 360 - turn },
          { id: 'sink', type: 'kitchenSink', position, width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7, rotation: 360 - turn },
        ])
        const what = `with a sink, turned ${turn} degrees, ${places} decimals`
        equal(tops(made).length, 2, what)
        equal(new Set(tops(made).map((n) => Math.round(n.rotation))).size, 1, `${what}: turned alike`)
        ok(tops(made).every((n) => Math.abs(Math.max(n.props.width, n.props.depth) - 800) < 10), `${what}: 0.8 m either side`)
      }
      // Two hobs 4 mm out of line: no slit between them.
      const hob = (id, x, y) => ({ id, type: 'stovetop', position: [x, y], width: 0.6, depth: 0.5, height: 0.02, elevation: 0.9 })
      const hobs = tops(drawn([[0, 0], [3, 0], [3, 0.6], [0, 0.6]], [hob('h1', 0.6, 0.3), hob('h2', 2, 0.304)]))
      const covered = hobs.reduce((sum, n) => sum + (n.props.width * n.props.depth) / 1e6, 0)
      ok(Math.abs(covered - (1.8 - 2 * 0.3)) < 0.004, `two hobs: ${covered} m² of worktop`)
      // A hob 15 mm from the end of a turned worktop is still cut out.
      for (const turn of [17, 30, 45, 73]) {
        const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)]
        const near = drawn(turned([[0, 0], [2.4, 0], [2.4, 0.6], [0, 0.6]], turn, 3), [{ ...hob('h', 0.315 * c - 0.3 * s + 1.2345, 0.315 * s + 0.3 * c), rotation: 360 - turn }])
        ok(!near.lists.losses.some((l) => /could not be cut/.test(l)), `a hob near the end, turned ${turn} degrees`)
      }
      for (const [what, outer] of Object.entries({
        'a corner cut off by 50 mm': [[0, 0], [2, 0], [2, 0.55], [1.95, 0.6], [0, 0.6]],
        'a taper of 60 mm': [[0, 0], [3, 0], [3, 0.66], [0, 0.6]],
        'the same, from its sloping edge': [[3, 0.66], [0, 0.6], [0, 0], [3, 0]],
      })) equal(drawn(outer).lists.nodes.filter((n) => n.id === 'top').map((n) => n.type), ['polyline'], what)
      // An exact outline is not touched, however small its steps.
      const strip = drawn(turned([[0, 0], [3, 0], [3, 0.012], [0, 0.012]], 30, 12))
      equal(tops(strip).map((n) => [n.props.width, n.props.depth].sort((a, b) => a - b)), [[12, 3000]], 'a 12 mm strip')
      // A turned floor opening keeps its outline exactly.
      const well = [[1, 1], [2.913, 1.585], [2.621, 2.541], [0.708, 1.956]]
      const hole = written(plan({ levels: [{ id: 'g', elevation: 0, height: 2.4 }], floorOpenings: [{ id: 'well', level: 'g', polygon: { outer: well } }] }))
      equal(hole.lists.nodes.filter((n) => n.id === 'well').map((n) => [n.type, n.points?.length]), [['slab', 4]], 'a turned floor opening')
    },
  },
  {
    name: "a wall whose faces have finishes gets the one seen from indoors; the report says which, and what is left out",
    async run() {
      const [brick, plaster, tile] = [{ material: 'brick', color: '#a4553a' }, { material: 'plaster', color: '#f4f4f2' }, { material: 'tile' }]
      // Outer walls clockwise along their inner faces, so indoors is on the right.
      const house = (outer, inner = {}, more = {}) => written(plan({
        ...more,
        walls: [
          ...[[[0, 0], [0, 4]], [[0, 4], [6, 4]], [[6, 4], [6, 0]], [[6, 0], [0, 0]]].map(([start, end], k) => ({ id: `w${k}`, start, end, leftWidth: 0.3, rightWidth: 0, ...outer })),
          { id: 'part', start: [3, 0], end: [3, 4], leftWidth: 0.05, rightWidth: 0.05, ...inner },
        ],
      }))
      const drawn = ({ lists, doc }, id) => doc.materials?.[lists.nodes.find((n) => n.id === id).material]?.name ?? null
      const said = ({ lists }, id) => lists.losses.filter((l) => l.startsWith(`${id}: `)).join('\n')

      const inside = house({ material: brick, rightFinish: plaster })
      equal(['w0', 'w1', 'w2', 'w3'].map((id) => drawn(inside, id)), Array(4).fill('Plaster #f4f4f2'), 'plaster inside a brick wall')
      ok(/drawn in plaster \(#f4f4f2\) on both sides, the finish of the face in a room; its brick \(#a4553a\) is left out/.test(said(inside, 'w0')), said(inside, 'w0'))
      await passes(inside.doc, 'finishes')
      equal(drawn(inside, 'part'), null, 'an unfinished wall is as it was')
      const outside = house({ material: plaster, leftFinish: brick })
      equal(drawn(outside, 'w0'), 'Plaster #f4f4f2', 'a brick outside face: the inside shows what the wall is made of')
      const bare = house({ leftFinish: brick })
      equal([drawn(bare, 'w0'), /drawn with none, as the face in a room has none; its brick \(#a4553a\) is left out/.test(said(bare, 'w0'))], [null, true], 'only an outside finish')
      const painted = house({ rightFinish: plaster })
      equal([drawn(painted, 'w0'), /left out/.test(said(painted, 'w0'))], ['Plaster #f4f4f2', false], 'only an inside finish: nothing is left out')

      // Between two rooms.
      equal(drawn(house({}, { leftFinish: tile, rightFinish: tile }), 'part'), 'Tile', 'both faces alike')
      equal(drawn(house({}, { material: brick, leftFinish: tile, rightFinish: plaster }), 'part'), 'Brick #a4553a', 'both indoors and different: what it is made of')
      equal(drawn(house({}, { leftFinish: tile, rightFinish: plaster }), 'part'), 'Tile', 'the same, and that is not said')
      equal([{ leftFinish: tile }, { rightFinish: tile }].map((f) => drawn(house({}, f), 'part')), ['Tile', 'Tile'], 'one face finished, whichever it is')

      // A walled garden behind the house, and a house inside a walled plot, are outdoors.
      const rooms = [{ id: 'r1', name: 'Living', point: [1.5, 2] }, { id: 'r2', name: 'Bedroom', point: [4.5, 2] }]
      const fences = (list) => list.map(([start, end], k) => ({ id: `fence${k}`, start, end, leftWidth: 0.1, rightWidth: 0, height: 1.8, material: brick }))
      const outer = (list) => plan({ rooms, walls: [...[[[0, 0], [0, 4]], [[0, 4], [6, 4]], [[6, 4], [6, 0]], [[6, 0], [0, 0]]].map(([start, end], k) => ({ id: `w${k}`, start, end, leftWidth: 0.3, rightWidth: 0, leftFinish: brick, rightFinish: plaster })), ...fences(list)] })
      for (const [what, list] of Object.entries({
        'a walled garden': [[[0, 4], [0, 12]], [[0, 12], [6, 12]], [[6, 12], [6, 4]]],
        'a walled plot': [[[-5, -5], [-5, 9]], [[-5, 9], [11, 9]], [[11, 9], [11, -5]], [[11, -5], [-5, -5]]],
      })) {
        const made = written(outer(list))
        equal(['w0', 'w1', 'w2', 'w3'].map((id) => drawn(made, id)), Array(4).fill('Plaster #f4f4f2'), what)
        ok(/the finish of the face in a room/.test(said(made, 'w1')), said(made, 'w1'))
      }
      const long = house({}, { start: [3, 0], end: [3, 8], leftFinish: tile, rightFinish: plaster })
      equal(drawn(long, 'part'), 'Tile', 'a wall that runs on outside')

      // An end cupboard no room is listed in; one side closed by a separator; a raised part of a room.
      const ring = [[[0, 0], [0, 4]], [[0, 4], [9, 4]], [[9, 4], [9, 0]], [[9, 0], [0, 0]]].map(([start, end], k) => ({ id: `w${k}`, level: 'main', start, end, leftWidth: 0.3, rightWidth: 0, material: brick, rightFinish: plaster }))
      const main = { levels: [{ id: 'main', elevation: 0, height: 3 }], rooms: [{ id: 'r', level: 'main', point: [2, 2] }] }
      const thin = (id, level, x) => ({ id, level, start: [x, 0], end: [x, 4], leftWidth: 0.05, rightWidth: 0.05, height: 2.4 })
      for (const [what, ofp] of Object.entries({
        'a cupboard': { ...main, walls: [...ring, thin('part', 'main', 8)] },
        'a separator': { ...main, walls: ring.filter((w) => w.id !== 'w2'), separators: [{ id: 's', level: 'main', start: [9, 4], end: [9, 0] }] },
        'a split level': { levels: [...main.levels, { id: 'plat', elevation: 0.6, height: 2.4 }], rooms: [...main.rooms, { id: 'p', level: 'plat', point: [7.5, 2] }], walls: [...ring, thin('step', 'plat', 6)] },
      })) {
        const made = written(plan(ofp))
        const outer = ofp.walls.filter((w) => w.material).map((w) => drawn(made, w.id))
        equal(outer, outer.map(() => 'Plaster #f4f4f2'), what)
      }

      // No enclosed space: what the wall is made of. A plan with no face finishes says nothing new.
      const alone = written(plan({ walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, material: brick, leftFinish: tile }] }))
      equal(drawn(alone, 'w'), 'Brick #a4553a', 'a wall on its own')
      ok(!house({ material: brick }).lists.losses.some((l) => /one material/.test(l)), 'no finishes: no line')
    },
  },
  {
    // OpenCalque makes a level's floor under its walls and the spaces they
    // close, and nowhere else (document schema, "level"; core rooms.ts,
    // levelFloor).
    name: "a mezzanine whose rooms no walls of its own close gets a floor inside the walls below that rise past it, less its floor opening",
    async run() {
      const ofp = plan({
        levels: [{ id: 'main', elevation: 0, height: 2.5 }, { id: 'mezz', name: 'Mezzanine', elevation: 2.7, height: 2.5 }],
        walls: [...box('main', 5.2), { id: 'part', level: 'mezz', start: [3, 0], end: [3, 1.8], leftWidth: 0.05, rightWidth: 0.05 }],
        rooms: [{ id: 'r1', level: 'mezz', point: [1.5, 1], name: 'Bedroom' }, { id: 'r2', level: 'main', point: [3, 3], name: 'Living' }],
        floorOpenings: [{ id: 'void', level: 'mezz', polygon: { outer: [[0, 2.5], [6, 2.5], [6, 4], [0, 4]] } }],
      })
      const { lists, doc } = written(ofp)
      const floors = lists.nodes.filter((n) => n.type === 'slab')
      equal(floors.map((n) => [n.parent, n.thickness, n.height]), [['mezz', 200, undefined]], 'one slab on the mezzanine, as thick as the gap under it')
      const sorted = (points) => points.map(({ x, y }) => [x, y]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
      equal(sorted(floors[0].points), [[0, -2500], [0, 0], [6000, -2500], [6000, 0]], 'inside the walls, less the void')
      equal(lists.entries.filter((e) => e.elementId === 'mezz').map((e) => e.kind), ['info'], 'said, as information')
      await passes(doc, 'mezzanine')

      // A level whose own walls close its rooms has OpenCalque's own floor.
      const closed = written(plan({ levels: ofp.levels, walls: [...box('main'), ...box('mezz')], rooms: ofp.rooms }))
      equal(closed.lists.nodes.filter((n) => n.type === 'slab').length, 0, 'no slab for a level with walls of its own')
    },
  },
  {
    // OpenCalque's swing doors have solid leaves; only its sliding doors and
    // its windows have glass (ext-architecture openingSolids.ts, doorSolids
    // and windowSolids). `meta` is free-form data for tools (document schema).
    name: 'a glazed swing door is written as a full-height casement window, a pane for each leaf, and read back as a glazed door',
    async run() {
      const ofp = plan({
        walls: [{ id: 'w', start: [0, 0], end: [6, 0], leftWidth: 0.3, rightWidth: 0 }],
        openings: [
          { id: 'garden', wall: 'w', kind: 'door', position: 2, width: 1.5, height: 2.1, leaves: 2, glazed: true },
          { id: 'half', wall: 'w', kind: 'door', position: 4.5, width: 0.8, glazed: true, hingeEnd: 'end' },
          { id: 'solid', wall: 'w', kind: 'door', position: 5.5, width: 0.8 },
        ],
      })
      const { lists, doc, node } = written(ofp)
      equal([node('garden').kind, node('garden').props], ['arch.window', { width: 1500, type: 'Casement', panes: 2, angle: 0, height: 2100, sillHeight: 0, sill: 0 }], 'the double door')
      equal([node('half').kind, node('half').props.panes, node('half').props.hinge], ['arch.window', 1, 'Left'], 'a single door, hinged as it was')
      equal(node('solid').kind, 'arch.door', 'an unglazed door stays a door')
      ok(lists.losses.some((l) => l.startsWith('garden: a glazed door: written as a full-height window, because OpenCalque glazes only sliding doors')), lists.losses.join('\n'))
      await passes(doc, 'glazed doors')
      const back = toOfp(doc).ofp.openings
      const of = (id) => back.find((o) => o.id === id)
      equal([of('garden').kind, of('garden').operation, of('garden').leaves, of('garden').glazed, of('garden').swingSide ?? 'left', of('garden').sillHeight], ['door', 'swing', 2, true, 'left', undefined], 'back: a glazed double door')
      equal([of('half').kind, of('half').leaves, of('half').hingeEnd, of('half').glazed], ['door', 1, 'end', true], 'back: a glazed single door, hinged where it was')
      near(of('garden').height, 2.1, 1e-9, 'back: its height')
      // A glazed door of an operation OpenCalque has no door for: one line, the window's.
      const pivot = written(plan({ walls: ofp.walls, openings: [{ id: 'p', wall: 'w', kind: 'door', position: 2, width: 1, glazed: true, operation: 'pivot' }] }))
      equal([pivot.node('p').kind, pivot.lists.losses.filter((l) => l.startsWith('p: '))], ['arch.window', ['p: a glazed pivot door: written as a full-height window, because OpenCalque has no such door and glazes only sliding doors; it has one glazed pane, drawn shut, and converted back to OFP it is a glazed swing door']], 'a glazed pivot door')
      equal(toOfp(pivot.doc).ofp.openings[0].operation, 'swing', 'back: a swing door')
      const unmarked = structuredClone(doc)
      delete unmarked.nodes.garden.meta
      equal(toOfp(unmarked).ofp.openings.find((o) => o.id === 'garden').kind, 'window', 'without the mark it is a window')
    },
  },
  {
    // A wall with `railing` is OpenCalque's railing; `railingStyle` "glass" a
    // glass panel, "posts" upright bars (document schema, OpenCalque 2.30).
    name: 'open walls are railings, of glass where their material is glass, else of posts, and come back as open walls',
    async run() {
      const wall = (id, start, end, extra = {}) => ({ id, start, end, leftWidth: 0.025, rightWidth: 0.025, height: 1.1, construction: 'open', ...extra })
      const ofp = plan({
        walls: [
          wall('bars', [0, 0], [4, 0], { material: { material: 'wood', color: '#8a5a2b' } }),
          wall('glass', [4, 0], [4, 3], { material: { material: 'glass' } }),
          wall('fence', [0, 3], [4, 3]),
          { id: 'solid', start: [0, 0], end: [0, 3], leftWidth: 0.1, rightWidth: 0.1 },
        ],
        openings: [{ id: 'gate', wall: 'fence', kind: 'gate', position: 2, width: 0.9 }],
      })
      const { lists, doc, node } = written(ofp)
      equal(['bars', 'glass', 'fence', 'solid'].map((id) => [node(id).railing, node(id).railingStyle]), [[true, 'posts'], [true, 'glass'], [undefined, undefined], [undefined, undefined]], 'railings')
      equal([node('bars').height, node('bars').thickness, node('bars').material !== undefined], [1100, 50, true], 'its height, thickness and material')
      ok(lists.losses.some((l) => l.startsWith('fence: an open wall (a railing or balustrade) with "gate" in it: OpenCalque\'s railings take no door or window')), lists.losses.join('\n'))
      ok(lists.losses.some((l) => l.startsWith("bars: an open wall (a railing or balustrade): drawn as OpenCalque's railing of posts") && l.endsWith('though the plan says it is made of wood')), lists.losses.join('\n'))
      ok(!lists.losses.some((l) => l.startsWith('glass:')), 'a glass balustrade is not reported')
      await passes(doc, 'railings')
      const back = toOfp(doc).ofp.walls
      const of = (id) => back.find((w) => w.id === id)
      equal([of('bars').construction, of('bars').material?.material, of('glass').construction, of('glass').material?.material, of('fence').construction, of('solid').construction], ['open', 'wood', 'open', 'glass', undefined, undefined], 'back: open walls')
      ok(!(of('bars').connections ?? []).some((c) => c.to === 'solid') && !(of('solid').connections ?? []).some((c) => c.to === 'bars'), 'back: a railing is not joined to the wall it meets')
      ok((of('bars').connections ?? []).some((c) => c.to === 'glass') || (of('glass').connections ?? []).some((c) => c.to === 'bars'), 'back: railings that meet are joined')

      // A solid railing drawn in OpenCalque: a wall in OFP, and a railing again on the way back.
      const solid = structuredClone(doc)
      solid.nodes.bars.railingStyle = 'solid'
      const r = toOfp(solid)
      const w = r.ofp.walls.find((x) => x.id === 'bars')
      equal([w.construction, w.extensions?.opencalque?.railing], [undefined, 'solid'], 'a solid railing: a wall, its style kept')
      ok(r.losses.some((l) => l.startsWith('bars: a solid railing')), r.losses.join('\n'))
      const again = written(r.ofp).node('bars')
      equal([again.railing, again.railingStyle], [true, 'solid'], 'and a solid railing again')
    },
  },
  {
    name: 'every drawing is written in format 19; drawings of format 18 and 19 are both read',
    async run() {
      const { doc } = written(plan({ walls: box() }))
      equal(doc.version, 19, 'format written')
      for (const version of [18, 19]) {
        const r = toOfp({ ...doc, version })
        equal(r.ofp.walls.length, 4, `format ${version} read`)
      }
    },
  },
  {
    name: 'the losses read as sentences: no undefined, no raw data, no names in camelCase, "an" before a vowel, US spelling',
    async run() {
      const types = ['oven', 'extractorHood', 'kingBed', 'kitchenIsland', 'kitchenSink', 'stovetop', 'coffeeTable', 'rug', 'tvUnit', 'shower', 'armchair', 'uprightPiano', 'other', 'deskChair', 'bed', 'bookcase']
      const ofp = plan({
        metadata: { name: 'x', description: 'y', created: 'z' },
        walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.2, construction: 'open', leftFinish: { material: 'plaster' }, tags: ['status:new'], confidence: 'low', extensions: { other: {} } }],
        openings: [
          { id: 'o1', wall: 'w', kind: 'window', position: 1, width: 0.6, operation: 'verticalSliding', inset: 0.1, revealFinish: { material: 'wood' } },
          { id: 'o2', wall: 'w', kind: 'door', position: 2.5, width: 1.2, leaves: 2, glazed: true, operation: 'folding' },
          { id: 'o3', wall: 'gone', kind: 'window', position: 1, width: 1 },
        ],
        items: types.map((type, k) => ({ id: `i${k}`, type, position: [k, 2], width: 0.6, depth: 0.6, height: 0.8, elevation: type === 'extractorHood' ? 1.6 : undefined, finish: { color: '#ffffff' } })),
        scaleBars: [{ id: 'sb', position: [0, 0], length: 2, units: 'feet' }],
        compasses: [{ id: 'c', position: [0, 0], size: 1, symbol: 'star' }],
      })
      const lines = [...toOpenCalque(ofp).losses]
      for (const name of await exampleNames()) lines.push(...toOpenCalque(await example(name)).losses)
      ok(lines.length > 40, 'precondition: many lines')
      const ids = new Set(['w', 'o1', 'o2', 'o3', 'sb', 'c', ...types.map((_, k) => `i${k}`)])
      for (const line of lines) {
        const text = line.replace(/^[A-Za-z0-9_.$-]+: /, (m) => (ids.has(m.slice(0, -2)) || /^[a-z0-9-]+: $/.test(m) ? '' : m))
        ok(!/undefined|null|NaN|[{}]/.test(text), `raw data: ${line}`)
        ok(!/\b[a-z]+[A-Z][A-Za-z]*\b/.test(text.replace(/OpenCalque/g, '')), `a camelCase name: ${line}`)
        ok(!/\ba [aeiou]/i.test(text.replace(/\ba (one|uni|use)/gi, '')), `"a" before a vowel: ${line}`)
        ok(!/\ban [^aeiou\s]/i.test(text), `"an" before a consonant: ${line}`)
        ok(!/centre|colour|metre/i.test(text), `British spelling: ${line}`)
        ok(!/\b(arch|furn|out|note)\.[a-z]/.test(text), `an OpenCalque kind's code: ${line}`)
      }
    },
  },
]
