import { checkOpenCalque } from '../../src/checks.mjs'
import { assemble, hostedPlace, tableSeats, toOpenCalque } from '../../src/to-opencalque.mjs'
import { toOfp } from '../../src/to-ofp.mjs'
import { course, middleAcross } from '../../src/adapter.mjs'
import { KINDS } from '../../src/tables.mjs'
import { EXPECTED_ITEMS } from '../expected-items.mjs'
import { clone, equal, example, exampleNames, near, nearPoint, ok, sample, spec } from '../lib.mjs'

async function convert(name) {
  const ofp = await example(name)
  const lists = toOpenCalque(ofp)
  const doc = assemble(lists, 'doc_test')
  return { ofp, lists, doc, back: toOfp(doc).ofp }
}

const byId = (list, id) => (list ?? []).find((e) => e.id === id)
const wallLength = (w) => Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1])
const fromStart = (o, wall) => (o.anchor === 'end' ? wallLength(wall) - o.position : o.position)
const hinged = (o) => o.kind !== 'doorway' && o.kind !== 'window' && ['swing', 'slidingFace', 'pocket', undefined].includes(o.operation) && (o.leaves ?? 1) === 1

export default [
  {
    name: "OFP's four examples' outputs pass checkOpenCalque (schema, integrity, props)",
    async run() {
      const s = await spec()
      for (const name of await exampleNames()) {
        const { doc } = await convert(name)
        equal(checkOpenCalque(doc, s).errors, [], `${name} output`)
      }
    },
  },
  {
    name: "every opening's insertion point lies on its wall's middle line (0.1 mm)",
    async run() {
      for (const name of await exampleNames()) {
        const { doc } = await convert(name)
        for (const node of Object.values(doc.nodes)) {
          if (KINDS[node.kind]?.role !== 'opening') continue
          const back = toOfp(doc).ofp.openings.find((o) => o.id === node.id)
          const wall = doc.nodes[back.wall]
          const { along, across } = course(wall).project(node)
          near(across, middleAcross(wall), 0.1, `${name} ${node.id}: across its wall`)
          ok(along >= -0.1 && along <= course(wall).length + 0.1, `${name} ${node.id}: along its wall`)
        }
      }
    },
  },
  {
    // Worked by hand: w-south runs (0, 0) to (4000, 0) on screen, drawn by its
    // inner face, 300 thick on its right, so its middle is 150 to the right
    // (y = 150). door-1's centre is 600 along it. It opens to the left of the
    // wall, into the room, so it is turned 180°: its own x runs back along the
    // wall, and its insertion jamb is at 600 + 450. Hinged at the jamb nearer the
    // wall's start, which is now at its own x = width: hinge "Right".
    name: 'example 01: the door placed as worked by hand',
    async run() {
      const { doc } = await convert('01-single-room')
      const door = doc.nodes['door-1']
      equal([door.kind, door.x, door.y, door.rotation, door.props.hinge, door.props.type], ['arch.door', 1050, 150, 180, 'Right', 'Single'], 'door-1')
      const wall = doc.nodes['w-south']
      equal([wall.a, wall.b, wall.thickness, wall.justify], [{ x: 0, y: 0 }, { x: 4000, y: 0 }, 300, 'left'], 'w-south')
    },
  },
  {
    name: "example 03: each level's walls are children of its level node, and the page holds only levels",
    async run() {
      const { ofp, doc } = await convert('03-two-level-house')
      for (const w of ofp.walls) equal(doc.nodes[w.id].parent, w.level, `${w.id} parent`)
      const page = Object.values(doc.nodes).find((n) => n.type === 'page')
      const onPage = Object.values(doc.nodes).filter((n) => n.parent === page.id).map((n) => n.type)
      equal([...new Set(onPage)], ['level'], 'what the page holds')
      equal(doc.nodes.first.slab, 250, 'the slab under the first floor')
    },
  },
  {
    name: 'back through to-ofp: walls, openings and rooms keep their geometry',
    async run() {
      for (const name of await exampleNames()) {
        const { ofp, back } = await convert(name)
        for (const w of ofp.walls ?? []) {
          const b = byId(back.walls, w.id)
          ok(b, `${name} ${w.id} comes back`)
          nearPoint(b.start, w.start, 1e-4, `${name} ${w.id} start`)
          nearPoint(b.end, w.end, 1e-4, `${name} ${w.id} end`)
          near(b.leftWidth, w.leftWidth, 1e-4, `${name} ${w.id} leftWidth`)
          near(b.rightWidth, w.rightWidth, 1e-4, `${name} ${w.id} rightWidth`)
        }
        for (const o of ofp.openings ?? []) {
          const b = byId(back.openings, o.id)
          ok(b, `${name} ${o.id} comes back`)
          const wall = byId(ofp.walls, o.wall)
          equal([b.wall, b.kind], [o.wall, o.kind], `${name} ${o.id} wall and kind`)
          near(fromStart(b, wall), fromStart(o, wall), 1e-4, `${name} ${o.id} position`)
          near(b.width, o.width, 1e-4, `${name} ${o.id} width`)
          if (o.kind !== 'doorway') equal(b.swingSide ?? 'left', o.swingSide ?? 'left', `${name} ${o.id} swingSide`)
          if (hinged(o)) equal(b.hingeEnd ?? 'start', o.hingeEnd ?? 'start', `${name} ${o.id} hingeEnd`)
        }
        for (const r of ofp.rooms ?? []) {
          const b = byId(back.rooms, r.id)
          ok(b, `${name} ${r.id} comes back`)
          nearPoint(b.point, r.point, 1e-4, `${name} ${r.id} point`)
          equal(b.name, r.name, `${name} ${r.id} name`)
        }
      }
    },
  },
  {
    name: 'items: each becomes the kind expected, and comes back as the type expected, within 1 mm',
    async run() {
      for (const name of await exampleNames()) {
        const { ofp, doc, back, lists } = await convert(name)
        for (const e of EXPECTED_ITEMS[name]) {
          const original = byId(ofp.items, e.id)
          const node = doc.nodes[e.id]
          ok(node, `${name} ${e.id} is written`)
          equal(node.type === 'parametric' ? node.kind : null, e.kind, `${name} ${e.id} kind`)
          const item = byId(back.items, e.id)
          equal(item?.type ?? null, e.back, `${name} ${e.id} comes back as`)
          if (item) {
            const where = original.host ? hostedPlace(byId(ofp.walls, original.host.wall), original)[0] : original.position
            nearPoint(item.position, where, 0.001, `${name} ${e.id} position`)
          }
          equal(lists.losses.some((l) => l.startsWith(`${e.id}: a `)), e.reported, `${name} ${e.id} reported`)
        }
      }
    },
  },
  {
    name: "the hosted radiator is placed where example 02's derived position says",
    async run() {
      const { ofp } = await convert('02-open-plan-flat')
      const radiator = byId(ofp.items, 'radiator-1')
      const [centre, rotation] = hostedPlace(byId(ofp.walls, 'w2'), radiator)
      nearPoint(centre, radiator.derived.position, 1e-9, 'centre')
      equal(rotation, radiator.derived.rotation, 'rotation')
    },
  },
  {
    name: 'losses: example 03 names the open wall and the level offset; example 02 names topHung',
    async run() {
      const three = (await convert('03-two-level-house')).lists.losses
      ok(three.some((l) => /^f-balustrade: an open wall/.test(l)), `example 03:\n${three.join('\n')}`)
      ok(three.some((l) => /^first: this level is drawn shifted on the plan/.test(l)), `example 03:\n${three.join('\n')}`)
      const two = (await convert('02-open-plan-flat')).lists.losses
      ok(two.some((l) => /^window-kitchen: a top-hung window: /.test(l)), `example 02:\n${two.join('\n')}`)
    },
  },
  {
    name: 'stairs both ways: a U and an L come back as they were; others become straight flights',
    run() {
      const doc = clone(sample('studio'))
      doc.nodes.lstair = { id: 'lstair', type: 'parametric', parent: 'page_1', order: 'a7V', kind: 'arch.stair.l', props: { steps: 12, before: 5, turn: 'Left' }, x: 500, y: 3500, rotation: 30 }
      const back = assemble(toOpenCalque(toOfp(doc).ofp), 'doc_test')
      const u = back.nodes.n_7ylt3fdizh
      equal([u.kind, u.x, u.y, u.props.steps, u.props.gap, u.props.turn], ['arch.stair.u', 3800, 3700, 16, 100, 'Right'], 'the U stair')
      const l = back.nodes.lstair
      equal([l.kind, l.x, l.y, l.rotation, l.props.steps, l.props.before, l.props.turn], ['arch.stair.l', 500, 3500, 30, 12, 5, 'Left'], 'the L stair')
      const zigzag = { openfloorplan: '0.0.1', stairs: [{ id: 's', start: [0, 0], direction: 0, width: 1, rise: 2.6, segments: [
        { type: 'flight', risers: 5, length: 1 }, { type: 'landing', turn: 'right', angle: 90 }, { type: 'flight', risers: 5, length: 1 },
        { type: 'landing', turn: 'right' }, { type: 'flight', risers: 4, length: 0.75 }] }] }
      const lists = toOpenCalque(zigzag)
      const flights = lists.nodes.filter((n) => n.kind === 'arch.stair')
      equal(flights.map((n) => [n.x, n.y, n.rotation ?? 0]), [[-500, 0, 0], [500, -2000, 90], [2500, -1000, 180]], 'three flights, each where the turns before it put it')
      ok(lists.losses.some((x) => /^s: a staircase of 3 flights and 2 landings: OpenCalque has no stair of this shape, so each flight is drawn as a straight stair of its own/.test(x)), lists.losses.join('\n'))
    },
  },
  {
    // Example 03's stairwell is guarded on two sides by open walls that meet at a
    // corner. OpenCalque has no open wall: each becomes a solid one, reported, and
    // the corner comes back as a connection.
    name: "example 03: both balustrades become walls, each reported, and come back joined",
    async run() {
      const { lists, back } = await convert('03-two-level-house')
      for (const id of ['f-balustrade', 'f-balustrade-end']) ok(lists.losses.some((l) => l.startsWith(`${id}: an open wall`)), `${id} reported\n${lists.losses.join('\n')}`)
      const joins = back.walls.flatMap((w) => (w.connections ?? []).map((c) => [w.id, c.at, c.to, c.toEnd ?? 'T']))
      ok(joins.some(([a, , b, end]) => end !== 'T' && [a, b].sort().join() === 'f-balustrade,f-balustrade-end'), `a corner between the two: ${JSON.stringify(joins)}`)
    },
  },
  {
    // OpenCalque draws floor(seats / 2) chairs, 450 mm wide, along each long side,
    // spaced length / that count apart (warehouse furniture.json, furn.table).
    name: "example 02's dining table gets seats whose chairs fit along it, as OpenCalque's own tables do",
    async run() {
      const { doc } = await convert('02-open-plan-flat')
      const { length, seats } = doc.nodes['table-1'].props
      equal([length, seats], [1200, 4], 'table-1: 1.2 m long, 4 seats')
      ok(length / Math.max(1, Math.floor(seats / 2)) >= 450, 'its chairs do not overlap')
      equal([1200, 1800, 2200].map(tableSeats), [4, 6, 8], "OpenCalque's own example tables")
      ok(tableSeats(500) === 2 && tableSeats(800) === 2, 'a short table: one chair a side')
    },
  },
]
