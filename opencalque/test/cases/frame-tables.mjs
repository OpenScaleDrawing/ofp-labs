import { generateNKeysBetween } from '../../vendor/fractional-indexing/index.js'
import { isOrderKey } from '../../src/checks.mjs'
import { angle, ofpAngleOf, ofpVector, place, toOcPoint, toOfpPoint, unplace } from '../../src/frame.mjs'
import { DOOR_TYPES, ITEM_KINDS, KINDS, WINDOW_TYPES, itemTypeOf } from '../../src/tables.mjs'
import { EXPECTED_ITEMS } from '../expected-items.mjs'
import { equal, example, exampleNames, near, ok, sample, SAMPLE_NAMES } from '../lib.mjs'

const grid = []
for (let x = -7000; x <= 7000; x += 1750) for (let y = -5000; y <= 5000; y += 1250) grid.push({ x, y })

export default [
  {
    name: 'points go to OFP and back unchanged, with y flipped',
    run() {
      for (const p of grid) {
        const q = toOfpPoint(p)
        equal(q, [p.x / 1000, -p.y / 1000], `${JSON.stringify(p)} to OFP`)
        equal(toOcPoint(q), p, `${JSON.stringify(p)} back`)
      }
    },
  },
  {
    name: 'placing in an object frame and back inverts, for every rotation and flip',
    run() {
      for (const rotation of [0, 30, 90, 135, 180, 270, 333.5]) {
        for (const flipX of [false, true]) {
          const t = { x: 1234.5, y: -678, rotation, flipX }
          for (const p of grid) {
            const back = unplace(place(p, t), t)
            near(back.x, p.x, 1e-6, `x of ${JSON.stringify(p)} at ${rotation}${flipX ? ' flipped' : ''}`)
            near(back.y, p.y, 1e-6, `y of ${JSON.stringify(p)} at ${rotation}${flipX ? ' flipped' : ''}`)
          }
        }
      }
    },
  },
  {
    name: 'angles: OpenCalque up the screen at rotation r is OFP direction r',
    run() {
      for (const r of [0, 45, 90, 180, 270, 359]) {
        const up = place({ x: 0, y: -1 }, { x: 0, y: 0, rotation: r })
        const [dx, dy] = [up.x, -up.y]
        near(ofpAngleOf([dx, dy]), angle(r), 1e-6, `rotation ${r}`)
        const [sx, sy] = ofpVector(r)
        near(sx, dx, 1e-9, `sin ${r}`)
        near(sy, dy, 1e-9, `cos ${r}`)
      }
      equal(angle(-90), 270, 'angle(-90)')
      equal(angle(720.0004), 0, 'angle(720.0004)')
    },
  },
  {
    name: 'order keys from the vendored library: valid and invalid vectors, and order',
    run() {
      for (const k of ['a0', 'az', 'b00']) ok(isOrderKey(k), `${k} is valid`)
      for (const k of ['a10', 'b0', 'a', '', '1a']) ok(!isOrderKey(k), `${k} is invalid`)
      ok('az' < 'b00', 'az sorts before b00')
      const keys = generateNKeysBetween(null, null, 500)
      ok(keys.every((k, i) => i === 0 || keys[i - 1] < k), '500 keys sort strictly')
      ok(keys.every(isOrderKey), '500 keys are all valid')
      equal(keys[keys.indexOf('az') + 1], 'b00', 'the key after az')
    },
  },
  {
    name: 'every kind in the four samples has a row',
    run() {
      const missing = new Set()
      for (const name of SAMPLE_NAMES) {
        for (const node of Object.values(sample(name).nodes)) if (node.type === 'parametric' && !KINDS[node.kind]) missing.add(`${name}: ${node.kind}`)
      }
      equal([...missing], [], 'kinds with no row')
    },
  },
  {
    // Transcribed from OpenCalque 2.23.0 packages/ext-architecture/src:
    // openings.ts line 52 (door `type`), line 140 with shared.ts line 46
    // (window types).
    name: "door and window types match OpenCalque's option lists",
    run() {
      equal(DOOR_TYPES, ['Single', 'Double', 'Sliding on wall', 'Double sliding on wall', 'Pocket', 'Sliding', 'Opening only'], 'door types')
      equal(WINDOW_TYPES, ['Casement', 'Tilt and turn', 'Fixed', 'Sliding'], 'window types')
      equal(KINDS['arch.door'].params.find((p) => p.key === 'type').options, DOOR_TYPES, 'arch.door type options')
      equal(KINDS['arch.window'].params.find((p) => p.key === 'type').options, WINDOW_TYPES, 'arch.window type options')
      equal(KINDS['arch.door'].params.find((p) => p.key === 'hinge').options, ['Left', 'Right'], 'arch.door hinge options')
    },
  },
  {
    name: 'every param of every row has a default of its type, among its options',
    run() {
      for (const [kind, row] of Object.entries(KINDS)) {
        for (const p of row.params) {
          ok(p.type === 'list' ? Array.isArray(p.default) : typeof p.default === p.type, `${kind} ${p.key}: default of type ${p.type}`)
          if (p.options) ok(p.options.includes(p.default), `${kind} ${p.key}: default among options`)
        }
        for (const k of [row.box?.[1], row.box?.[2], row.height]) if (typeof k === 'string') ok(row.params.some((p) => p.key === k), `${kind}: size param ${k} exists`)
      }
    },
  },
  {
    name: "every item of OFP's examples has an expected outcome, and the table gives it",
    async run() {
      for (const name of await exampleNames()) {
        const items = (await example(name)).items ?? []
        const expected = EXPECTED_ITEMS[name]
        ok(expected, `${name} has an expectation`)
        equal(items.map((i) => i.id), expected.map((e) => e.id), `${name}: the items expected`)
        for (const e of expected) {
          const kind = ITEM_KINDS[e.type]?.kind ?? null
          equal(kind, e.kind, `${name} ${e.id}: kind`)
          if (kind) equal(itemTypeOf(kind, ITEM_KINDS[e.type].props ?? {}), e.back, `${name} ${e.id}: type back`)
        }
      }
    },
  },
]
