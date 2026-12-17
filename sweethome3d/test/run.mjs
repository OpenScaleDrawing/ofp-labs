// npm test: everything that runs from a clean clone, with no environment
// variables and nothing installed. OFP schema validation needs an
// OpenFloorPlan checkout and is `npm run validate`'s job.
//
// Exit: 0 every test ran and passed; 1 a test failed; 2 no tests ran.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { convert, counts } from '../src/sh3d-to-ofp.mjs'
import { isZip, readZip, writeZip } from '../src/zip.mjs'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = join(HERE, '..')
export const FIXTURES = join(HERE, 'fixtures')

const tests = []
const test = (name, fn) => tests.push({ name, fn })

export function assert (cond, msg) {
  if (!cond) throw new Error(msg)
}
export function assertEqual (actual, expected, msg) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  if (a !== e) throw new Error(`${msg}\n        expected ${e}\n        got      ${a}`)
}
const read = p => readFileSync(join(FIXTURES, p), 'utf8')

// ---- Sweet Home 3D -> OFP: counts written by hand from each fixture ----

const EXPECTED_COUNTS = {
  // four walls, the round one as a chain of six; a door and a window; two
  // boxes; one room; one dimension; one label
  'ofp-test-1': { walls: 9, openings: 2, rooms: 1, areas: 0, items: 2, levels: 0, floorOpenings: 0, labels: 1, dimensions: 1, shapes: 0 },
  // four walls on each of two levels, a window upstairs, the stair as an
  // item, and the hole it cuts in the upper floor
  'levels-stair': { walls: 8, openings: 1, rooms: 2, areas: 0, items: 1, levels: 2, floorOpenings: 1, labels: 0, dimensions: 0, shapes: 0 },
  // a two-line label, a dimension, a curved and a straight polyline
  drawing: { walls: 0, openings: 0, rooms: 0, areas: 0, items: 0, levels: 0, floorOpenings: 0, labels: 1, dimensions: 1, shapes: 2 },
  // a group of two pieces, flattened, and one piece outside it
  group: { walls: 0, openings: 0, rooms: 0, areas: 0, items: 3, levels: 0, floorOpenings: 0, labels: 0, dimensions: 0, shapes: 0 }
}

for (const [name, expected] of Object.entries(EXPECTED_COUNTS)) {
  test(`sh3d -> ofp: ${name} counts`, () => {
    const { ofp } = convert(read(`sh3d/${name}.xml`))
    assertEqual(counts(ofp), expected, `${name}: element counts`)
  })
}

test('sh3d -> ofp: ofp-test-1 matches its recorded reading', () => {
  const { ofp } = convert(read('sh3d/ofp-test-1.xml'))
  assertEqual(ofp, JSON.parse(read('sh3d/ofp-test-1.ofp.json')), 'ofp-test-1 reading changed')
})

test('sh3d -> ofp: the stair cuts the upper floor where its footprint is', () => {
  const { ofp } = convert(read('sh3d/levels-stair.xml'))
  const [hole] = ofp.floorOpenings
  assertEqual(hole.level, 'lvl1', 'floor opening level')
  assertEqual(hole.polygon.outer, [[0.15, -0.5], [0.15, -3.5], [1.05, -3.5], [1.05, -0.5]], 'floor opening outline')
})

test('sh3d -> ofp: a group becomes a tag on each of its pieces', () => {
  const { ofp } = convert(read('sh3d/group.xml'))
  assertEqual(ofp.items.map(i => i.tags ?? null), [['Dining set'], ['Dining set'], null], 'tags')
})

test('sh3d -> ofp: a file with no <home> is refused', () => {
  let threw = false
  try { convert('<?xml version="1.0"?><nothome/>') } catch { threw = true }
  assert(threw, 'expected an error')
})

// ---- zip ----

test('zip: reads the PowerShell-made .sh3d fixture', () => {
  const entries = readZip(readFileSync(join(FIXTURES, 'sh3d/ofp-test-1.sh3d')))
  assertEqual([...entries.keys()].sort(), ['Home.xml', 'box.obj'], 'entry names')
  assert(entries.get('Home.xml').equals(readFileSync(join(FIXTURES, 'sh3d/ofp-test-1.xml'))), 'Home.xml differs from ofp-test-1.xml')
})

test('zip: every bit flip inside Home.xml\'s compressed data that changes it is caught', () => {
  const original = readFileSync(join(FIXTURES, 'sh3d/ofp-test-1.sh3d'))
  const xml = readFileSync(join(FIXTURES, 'sh3d/ofp-test-1.xml'))
  let at = 0
  while (!(original.readUInt32LE(at) === 0x04034b50 && original.subarray(at + 30, at + 30 + original.readUInt16LE(at + 26)).toString() === 'Home.xml')) at++
  const dataAt = at + 30 + original.readUInt16LE(at + 26) + original.readUInt16LE(at + 28)
  const packedSize = original.readUInt32LE(at + 18)
  assert(packedSize > 20, 'Home.xml has no compressed size in its local header')
  let byCrc = 0
  for (let i = 0; i < packedSize; i++) {
    const bytes = Buffer.from(original)
    bytes[dataAt + i] ^= 0x10
    let message = ''
    try {
      // a flip in the stream's unused padding bits changes nothing
      assert(readZip(bytes).get('Home.xml').equals(xml), `flip at ${i} changed Home.xml and was not caught`)
      continue
    } catch (e) { message = e.message }
    assert(/damaged zip: Home\.xml/.test(message), `flip at ${i}: expected Home.xml to be reported damaged, got "${message}"`)
    if (/CRC/.test(message)) byCrc++
  }
  assert(byCrc > 0, 'no flip reached the CRC check')
})

test('zip: writing the same entries twice gives the same bytes, and reads back', () => {
  const entries = [{ name: 'Home.xml', data: read('sh3d/ofp-test-1.xml') }, { name: 'box.obj', data: read('sh3d/box.obj') }]
  const a = writeZip(entries), b = writeZip(entries)
  assert(a.equals(b), 'two writes differ')
  const back = readZip(a)
  for (const e of entries) assertEqual(back.get(e.name).toString('utf8'), e.data, `${e.name} round trip`)
  assert(isZip(a) && !isZip(Buffer.from('<?xml')), 'zip sniffing')
})

// ---- run ----

let failed = 0
for (const t of tests) {
  try {
    await t.fn()
    console.log(`PASS  ${t.name}`)
  } catch (e) {
    failed++
    console.log(`FAIL  ${t.name}\n      ${e.message}`)
  }
}
console.log(`\n${tests.length - failed} passed, ${failed} failed`)
console.log('OFP schema validation is not part of npm test: run npm run validate with OFP_SPEC_DIR set.')
process.exitCode = tests.length === 0 ? 2 : failed ? 1 : 0
