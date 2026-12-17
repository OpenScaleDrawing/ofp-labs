import { checkOfp } from '../../src/checks.mjs'
import { KINDS } from '../../src/tables.mjs'
import { toOfp } from '../../src/to-ofp.mjs'
import { clone, equal, nearPoint, ok, sample, SAMPLE_NAMES, spec } from '../lib.mjs'

const NOT_ITEMS = new Set(['opening', 'stair', 'compass', 'levelMark', 'scaleBar', 'worktop', 'floorOpening'])

export default [
  {
    name: "the four samples' outputs, items and drawing layer included, pass checkOfp",
    async run() {
      const s = await spec()
      for (const name of SAMPLE_NAMES) equal(checkOfp(toOfp(sample(name)).ofp, s).errors, [], `${name} output`)
    },
  },
  {
    name: 'item count: parametric objects that are not openings, stairs or notes, plus placed components',
    run() {
      for (const name of SAMPLE_NAMES) {
        const doc = sample(name)
        const nodes = Object.values(doc.nodes)
        const expected = nodes.filter((n) => n.type === 'parametric' && !NOT_ITEMS.has(KINDS[n.kind]?.role)).length + nodes.filter((n) => n.type === 'instance').length
        equal(toOfp(doc).ofp.items?.length ?? 0, expected, `${name}: items`)
      }
    },
  },
  {
    name: "apartment's losses name its paper",
    run() {
      const { losses } = toOfp(sample('apartment'))
      ok(losses.some((l) => /^n_miqgy0cr4q: a paper/.test(l)), `losses:\n${losses.join('\n')}`)
    },
  },
  {
    name: 'an unknown kind becomes an "other" item and a loss',
    run() {
      const doc = clone(sample('house'))
      const page = Object.values(doc.nodes).find((n) => n.type === 'page').id
      doc.nodes.n_unknown = { id: 'n_unknown', type: 'parametric', parent: page, order: 'a0V', kind: 'ext.gazebo', props: {}, x: 1000, y: -2000 }
      const { ofp, losses } = toOfp(doc)
      const item = ofp.items.find((i) => i.id === 'n_unknown')
      equal([item?.type, item?.width, item?.depth], ['other', 0.5, 0.5], 'the item')
      nearPoint(item.position, [1, 2], 1e-9, 'at its insertion point')
      ok(losses.some((l) => /^n_unknown: ext\.gazebo: a kind this converter does not know/.test(l)), `losses:\n${losses.join('\n')}`)
    },
  },
  {
    name: 'studio against its hand conversion (provisional values): placed tables, text, dimensions',
    run() {
      const { ofp } = toOfp(sample('studio'))
      const tables = ofp.items.filter((i) => i.name === 'Table for two')
      equal(tables.map((t) => [t.type, t.width, t.depth, t.rotation ?? 0]), [['other', 1.2, 0.95, 0], ['other', 1.2, 0.95, 90]], 'two tables')
      nearPoint(tables[0].position, [1.3, -0.975], 1e-4, 'first table')
      nearPoint(tables[1].position, [2.725, -2.6], 1e-4, 'second table')
      const label = ofp.labels.find((l) => l.id === 'n_5rlw5iinbp')
      nearPoint(label.position, [1.505, -3.23], 1e-4, 'living room label centre')
      equal(ofp.dimensions.map((d) => d.offset), [0.7, -0.7], 'dimension offsets, sign reversed')
    },
  },
  {
    name: 'box-sized objects: the centre is the box centre, turned and flipped',
    run() {
      const doc = clone(sample('apartment'))
      const sofa = Object.values(doc.nodes).find((n) => n.kind === 'arch.sofa')
      Object.assign(sofa, { x: 1000, y: 2000, rotation: 90, flipX: true })
      const item = toOfp(doc).ofp.items.find((i) => i.id === sofa.id)
      // Box 1600 × 850 from the insertion point; flipped, its centre is at
      // (-800, 425) in its frame, then turned 90° clockwise on screen: (-425, -800).
      nearPoint(item.position, [(1000 - 425) / 1000, -(2000 - 800) / 1000], 1e-6, 'sofa centre')
      equal([item.type, item.width, item.depth, item.rotation, item.mirror], ['twoSeatSofa', 1.6, 0.85, 90, true], 'sofa')
    },
  },
]
