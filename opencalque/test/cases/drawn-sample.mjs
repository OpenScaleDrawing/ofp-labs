// Readings of a drawing made in OpenCalque to test what its examples do not
// hold: levels, a curved wall, a wall drawn by its face, a door set to open on
// the other side, a wall lined with a thin wall of another material and a door
// through both, and a U stair. Each expected value was read from the drawing's
// own screenshots. The drawing is kept outside this repository; without it
// these cases are skipped (test/lib.mjs).

import { checkOfp, checkOpenCalque } from '../../src/checks.mjs'
import { assemble, toOpenCalque } from '../../src/to-opencalque.mjs'
import { toOfp } from '../../src/to-ofp.mjs'
import { drawnSample, equal, near, nearPoint, ok, spec } from '../lib.mjs'

const LOWER = 'level_nsdpnmkj1w'
const UPPER = 'level_5byug0fm9i'
const byId = (list, id) => (list ?? []).find((e) => e.id === id)
const convert = () => toOfp(drawnSample())

export default [
  {
    name: 'drawn sample: converts both ways, each output passing its check',
    async run() {
      const doc = drawnSample()
      const s = await spec()
      const { ofp } = toOfp(doc)
      equal(checkOfp(ofp, s).errors, [], 'to OFP')
      equal(checkOpenCalque(assemble(toOpenCalque(ofp), 'doc_test'), s).errors, [], 'and back')
    },
  },
  {
    name: 'drawn sample: two levels stacked from 0, each wall on its own',
    run() {
      const { ofp } = convert()
      equal(ofp.levels.map((l) => [l.id, l.name, l.elevation, l.height]), [[LOWER, 'Level 0', 0, 2.5], [UPPER, 'Level 1', 2.5, 2.5]], 'levels')
      equal(byId(ofp.walls, 'n_cvfe349cpe').level, LOWER, 'a wall of the lower plan')
      equal(byId(ofp.walls, 'n_d83g7a6dcm').level, UPPER, 'a wall of the upper plan')
    },
  },
  {
    // The upper plan's west wall bows outwards, away from the room, by 0.8 m:
    // a circle of radius 2.9 m about (2.1, -1).
    name: 'drawn sample: the curved wall becomes a chain along its arc, bowing outwards',
    run() {
      const { ofp } = convert()
      const chain = ofp.walls.filter((w) => w.id === 'n_ebrgx5zbps' || w.id.startsWith('n_ebrgx5zbps-'))
      ok(chain.length >= 2, `a chain, not one straight wall: ${chain.length} wall(s)`)
      nearPoint(chain[0].start, [0, -3], 1e-4, 'the chain starts at the wall\'s start')
      nearPoint(chain.at(-1).end, [0, 1], 1e-4, 'and ends at its end')
      for (const w of chain) near(Math.hypot(w.start[0] - 2.1, w.start[1] + 1), 2.9, 1e-3, `${w.id} on the arc`)
      near(Math.min(...chain.map((w) => w.end[0])), -0.8, 1e-3, 'the arc reaches 0.8 m west of its chord')
      equal(chain[0].extensions?.opencalque?.bulge, -800, 'the bulge is kept')
    },
  },
  {
    // "Reference line on right" (as seen): the line is the east face, the
    // thickness to its west.
    name: 'drawn sample: a wall drawn by its face keeps its thickness on the side drawn',
    run() {
      const w = byId(convert().ofp.walls, 'n_2ep48xrhce')
      equal([w.start, w.end, w.leftWidth, w.rightWidth], [[6.7, 1], [6.7, -3], 0, 0.2], 'n_2ep48xrhce')
    },
  },
  {
    // Both doors hang on their west jamb; the plain one opens out of the room
    // (south), the one set to "Other side" into it (north).
    name: 'drawn sample: "Other side" puts the leaf on the other side, on the same jamb',
    run() {
      const { openings } = convert().ofp
      const plain = byId(openings, 'n_b5kth40bft')
      const other = byId(openings, 'n_j7tnxiva2v')
      equal([plain.wall, plain.swingSide, plain.hingeEnd], ['n_0mg0f5e906', 'left', 'end'], 'the plain door')
      equal([other.wall, other.swingSide, other.hingeEnd], ['n_0mg0f5e906', 'right', 'end'], 'the door set to the other side')
    },
  },
  {
    // Brick (x 6.8 to 6.9) lined with mineral wool (6.9 to 7.0); the door is in
    // the brick, and OpenCalque cuts the lining too.
    name: 'drawn sample: the lined wall: the door is in the brick, and the lost cut is reported',
    run() {
      const { ofp, losses } = convert()
      equal(byId(ofp.openings, 'n_6mmjwxtoet').wall, 'n_9ip0e4ihsp', 'the door\'s wall')
      const brick = byId(ofp.walls, 'n_9ip0e4ihsp')
      const wool = byId(ofp.walls, 'n_b6kb4vrtue')
      equal([brick.leftWidth, brick.rightWidth, wool.leftWidth, wool.rightWidth], [0.1, 0, 0.1, 0], 'each drawn by the face they share')
      ok(losses.some((l) => /^n_b6kb4vrtue, n_9ip0e4ihsp: walls laid against each other.*n_6mmjwxtoet cuts both in OpenCalque, only its own wall in OFP/.test(l)), losses.join('\n'))
    },
  },
  {
    name: 'drawn sample: the U stair climbs from the lower level to the upper',
    run() {
      const stair = byId(convert().ofp.stairs, 'n_nka6jz5r74')
      equal([stair.from, stair.to, stair.direction], [LOWER, UPPER, 0], 'levels and direction')
      nearPoint(stair.start, [0.55, -2.16], 1e-4, 'start')
      equal(stair.segments.filter((g) => g.type === 'flight').map((g) => g.risers), [9, 9], 'flights')
    },
  },
  {
    name: 'drawn sample: a window standing in no wall is kept in the extension and comes back',
    run() {
      const doc = drawnSample()
      const { ofp, losses } = toOfp(doc)
      ok((ofp.extensions.opencalque.unhosted ?? []).some((n) => n.id === 'n_87k7sbnlt2'), 'kept in the extension')
      ok(losses.some((l) => l.startsWith('n_87k7sbnlt2: arch.window standing in no wall')), losses.join('\n'))
      const back = assemble(toOpenCalque(ofp), 'doc_test').nodes.n_87k7sbnlt2
      equal([back.kind, back.x, back.y, back.parent], ['arch.window', -1800, 3400, UPPER], 'back')
    },
  },
  {
    // Its box is 2600 × 1800 from its corner at (-2000, -2700) on screen.
    name: 'drawn sample: the corner sofa is a sofa its box, centred',
    run() {
      const sofa = byId(convert().ofp.items, 'n_w0gzkso40t')
      equal([sofa.type, sofa.width, sofa.depth, sofa.level], ['sofa', 2.6, 1.8, UPPER], 'the sofa')
      nearPoint(sofa.position, [-0.7, 1.8], 1e-4, 'its centre')
    },
  },
  {
    name: 'drawn sample 1a: a wall of its own height keeps it both ways',
    run() {
      const { ofp } = toOfp(drawnSample('sample1a'))
      const wall = byId(ofp.walls, 'n_2ep48xrhce')
      equal(wall.height, 3, 'to OFP: 3 m')
      equal(ofp.walls.filter((w) => w.height !== undefined).map((w) => w.id), ['n_2ep48xrhce'], 'no other wall has a height')
      equal(assemble(toOpenCalque(ofp), 'doc_test').nodes.n_2ep48xrhce.height, 3000, 'back: 3000 mm')
    },
  },
]
