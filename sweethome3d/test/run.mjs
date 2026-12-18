// npm test: everything that runs from a clean clone, with no environment
// variables and nothing installed. OFP schema validation needs an
// OpenFloorPlan checkout and is `npm run validate`'s job.
//
// Exit: 0 every test ran and passed; 1 a test failed; 2 no tests ran.

import { readFileSync, readdirSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { convert, convert as toOfp, counts } from '../src/sh3d-to-ofp.mjs'
import { normalise, compare } from '../src/normalise.mjs'
import { roomOutline } from '../src/room-outline.mjs'
import { scan, MARKERS } from './guard.mjs'
import { ringArea, ringTouchesItself } from '../src/geometry.mjs'
import { isZip, readZip, writeZip } from '../src/zip.mjs'
import * as models from '../src/models.mjs'
import { convert as toSh3d, FORMAT_VERSION } from '../src/ofp-to-sh3d.mjs'
import { parseXml } from '../src/xml.mjs'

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

test('sh3d -> ofp: a room outline that touches itself is not written as one', () => {
  assert(!ringTouchesItself([[0, 0], [4, 0], [4, 3], [0, 3]]), 'a rectangle')
  assert(ringTouchesItself([[0, 0], [4, 0], [4, 3], [2, 0], [0, 3]]), 'a vertex on another edge')
  assert(ringTouchesItself([[0, 0], [4, 3], [4, 0], [0, 3]]), 'a bow tie')
  assert(ringTouchesItself([[0, 0], [4, 0], [3, 0], [3, 3]]), 'an edge folding back')
  const xml = "<home><room id='r' name='Spike'><point x='0' y='0'/><point x='400' y='0'/><point x='400' y='300'/><point x='200' y='0'/><point x='0' y='300'/></room></home>"
  const { ofp, notes } = convert(xml)
  assertEqual(ofp.rooms[0].derived, undefined, 'derived')
  assert(notes.some(n => /room r: .*touches itself/.test(n)), 'no note')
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

// ---- models ----

function parseObj (text) {
  const v = [], faces = [], objects = []
  for (const line of text.split('\n')) {
    const [k, ...rest] = line.trim().split(/\s+/)
    if (k === 'v') {
      const p = rest.map(Number)
      assert(p.length === 3 && p.every(Number.isFinite), `bad vertex "${line}"`)
      v.push(p)
    } else if (k === 'f') faces.push(rest.map(s => parseInt(s, 10)))
    else if (k === 'o') objects.push(rest.join(' '))
    else if (k === 'mtllib' || k === 'usemtl' || k === 'g') objects.push(`${k} ${rest.join(' ')}`)
    else assert(k === '' || k === '#', `unexpected OBJ line "${line}"`)
  }
  return { v, faces, objects }
}

// The cuboid each group of 8 vertices describes, as [min, max].
const parts = obj => Array.from({ length: obj.v.length / 8 }, (_, b) => {
  const pts = obj.v.slice(b * 8, b * 8 + 8)
  return [0, 1, 2].map(k => Math.min(...pts.map(p => p[k]))).concat([0, 1, 2].map(k => Math.max(...pts.map(p => p[k]))))
})

for (const [name, text] of Object.entries({ box: models.box(), door: models.door(), doorway: models.door({ leaf: false }), window: models.window(), stair: models.stair(14) })) {
  test(`models: ${name} parses, its faces are in range, it fills the unit cube`, () => {
    const obj = parseObj(text)
    assert(obj.v.length > 0 && obj.faces.length > 0, 'no geometry')
    for (const f of obj.faces) assert(f.length >= 3 && f.every(i => Number.isInteger(i) && i >= 1 && i <= obj.v.length), `face out of range: ${f}`)
    for (let k = 0; k < 3; k++) {
      const lo = Math.min(...obj.v.map(p => p[k])), hi = Math.max(...obj.v.map(p => p[k]))
      assert(Math.abs(lo) < 1e-9 && Math.abs(hi - 1) < 1e-9, `axis ${'xyz'[k]} spans ${lo}..${hi}, not 0..1`)
    }
  })
}

test('models: the door\'s leaf is at the front (+z) and the doorway has none', () => {
  const door = parts(parseObj(models.door())), doorway = parts(parseObj(models.door({ leaf: false })))
  assertEqual(door.length, doorway.length + 1, 'part counts')
  const leaf = door.at(-1)
  assert(leaf[2] > 0.5 && leaf[5] < 1, `leaf spans z ${leaf[2]}..${leaf[5]}, not in the front half`)
  assert(leaf[3] - leaf[0] > 0.8 && leaf[4] - leaf[1] > 0.8, 'leaf does not fill the opening')
})

test('models: the stair climbs from front to back, its top step at y = 1', () => {
  const steps = parts(parseObj(models.stair(14)))
  assertEqual(steps.length, 14, 'step count')
  const first = steps[0], top = steps.at(-1)
  assert(Math.abs(first[5] - 1) < 1e-9 && Math.abs(first[4] - 1 / 14) < 1e-6, 'lowest step is not at the front')
  assert(Math.abs(top[4] - 1) < 1e-9 && Math.abs(top[2]) < 1e-9, 'top step is not at the back at full height')
  for (let i = 1; i < steps.length; i++) assert(steps[i][4] > steps[i - 1][4] && steps[i][5] <= steps[i - 1][5] + 1e-9, `step ${i} does not rise towards the back`)
})

// ---- OFP -> Sweet Home 3D: what the writer writes ----

// Required attributes of each element the writer may write: our own list,
// read from Sweet Home 3D's published DTD. Nothing checks a file against the
// DTD (it is documentation, and not a valid DTD), so this is the check that
// the writer leaves nothing out that the format says is required.
const REQUIRED = {
  home: [],
  property: ['name', 'value'],
  compass: ['x', 'y', 'diameter'],
  level: ['id', 'name', 'elevation', 'floorThickness', 'height'],
  pieceOfFurniture: ['name', 'x', 'y', 'width', 'depth', 'height'],
  doorOrWindow: ['name', 'x', 'y', 'width', 'depth', 'height'],
  sash: ['xAxis', 'yAxis', 'width', 'startAngle', 'endAngle'],
  wall: ['id', 'xStart', 'yStart', 'xEnd', 'yEnd', 'thickness'],
  room: [],
  point: ['x', 'y'],
  polyline: [],
  dimensionLine: ['xStart', 'yStart', 'xEnd', 'yEnd', 'offset'],
  label: ['x', 'y'],
  textStyle: ['fontSize'],
  text: []
}
// Attributes whose value is a number, wherever they appear.
const NUMERIC = /^(x|y|xStart|yStart|xEnd|yEnd|width|depth|height|thickness|elevation|angle|diameter|northDirection|offset|fontSize|floorThickness|elevationIndex|nameXOffset|nameYOffset|wallHeight|xAxis|yAxis|startAngle|endAngle|wallThickness|wallDistance)$/

export function writtenHomeProblems (xml) {
  const problems = []
  const root = parseXml(xml)
  const homes = root.children.filter(c => c.name === 'home')
  if (homes.length !== 1) return ['not exactly one <home> root']
  if (homes[0].attrs.version !== FORMAT_VERSION) problems.push(`home version ${homes[0].attrs.version}`)
  const ids = new Set()
  ;(function walk (node) {
    if (!(node.name in REQUIRED)) problems.push(`unexpected element <${node.name}>`)
    for (const a of REQUIRED[node.name] || []) if (node.attrs[a] === undefined) problems.push(`<${node.name}> lacks ${a}`)
    for (const [k, v] of Object.entries(node.attrs)) if (NUMERIC.test(k) && !/^-?\d+(\.\d+)?$/.test(v)) problems.push(`<${node.name} ${k}='${v}'> is not a plain number`)
    if (node.attrs.id !== undefined) {
      if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(node.attrs.id)) problems.push(`id '${node.attrs.id}' is not an XML name`)
      if (ids.has(node.attrs.id)) problems.push(`duplicate id '${node.attrs.id}'`)
      ids.add(node.attrs.id)
    }
    node.children.forEach(walk)
  })(homes[0])
  return problems
}

const ofpFixtures = () => readdirSync(join(FIXTURES, 'ofp')).filter(n => n.endsWith('.json')).sort()

for (const name of ofpFixtures()) {
  test(`ofp -> sh3d: ${name} writes every required attribute and no unknown element`, () => {
    const { xml, entries } = toSh3d(JSON.parse(read(`ofp/${name}`)))
    assertEqual(writtenHomeProblems(xml), [], 'problems')
    assertEqual(entries[0].name, 'Home.xml', 'first entry')
    for (const m of xml.matchAll(/ model='([^']*)'/g)) assert(entries.some(e => e.name === m[1]), `model ${m[1]} has no entry`)
  })
}

test('ofp -> sh3d: the required-attribute check catches a missing attribute and a stray element', () => {
  const problems = writtenHomeProblems("<?xml version='1.0'?>\n<home version='7400'><wall id='w' xStart='0' yStart='0' xEnd='1' yEnd='0'/><camera/></home>")
  assertEqual(problems, ['<wall> lacks thickness', 'unexpected element <camera>'], 'problems')
})

// ---- OFP -> Sweet Home 3D -> OFP: openings, stairs, floor openings ----

const viaSh3d = doc => toOfp(toSh3d(doc).xml).ofp

for (const file of ['sh3d/ofp-test-1.ofp.json', 'ofp/anchor-end.json']) {
  test(`round trip: ${file} keeps every opening's world centre, size, sill, kind, leaves, hinge, swing and shape`, () => {
    const a = JSON.parse(read(file))
    const na = normalise(a), nb = normalise(viaSh3d(a))
    assert(Object.keys(na.out.openings).length === a.openings.length && a.openings.length > 0, 'openings not all reduced')
    assertEqual(Object.keys(nb.out.openings).sort(), Object.keys(na.out.openings).sort(), 'opening ids')
    assertEqual(compare(na, nb).filter(d => d.startsWith('openings')), [], 'opening differences')
  })
}

test('round trip: the comparison sees a swing side, a hinge and a 2 mm move', () => {
  const a = JSON.parse(read('ofp/anchor-end.json'))
  const nb = normalise(viaSh3d(a))
  nb.out.openings['door-end'].swingSide = 'left'
  nb.out.openings['door-pair'].hingeEnd = 'end'
  nb.out.openings.arch.centre = [nb.out.openings.arch.centre[0] + 0.002, nb.out.openings.arch.centre[1]]
  assertEqual(compare(normalise(a), nb).length, 3, 'differences found')
})

test('ofp -> sh3d: example 03\'s stair reaches the floor above and cuts the stairwell', () => {
  const a = JSON.parse(read('ofp/03-two-level-house.json'))
  const { xml } = toSh3d(a)
  const stair = parseXml(xml).children[0].children.find(c => c.attrs.id === 'stair-1')
  assertEqual(stair.attrs.height, '265.0', 'stair height (cm)')
  const holes = toOfp(xml).ofp.floorOpenings
  assertEqual(holes.length, 1, 'floor openings read back')
  assertEqual(holes[0].level, 'first', 'floor opening level')
  const want = normalise(a).out.floorOpenings[0].ring, got = normalise({ openfloorplan: '0.0.1', levels: a.levels, floorOpenings: holes }).out.floorOpenings[0].ring
  assertEqual(got.length, want.length, 'corner count')
  got.forEach((p, i) => assert(Math.hypot(p[0] - want[i][0], p[1] - want[i][1]) <= 0.001, `corner ${i}: ${p} vs ${want[i]}`))
})

// ---- room outlines ----

const outlineArea = (file, roomId) => {
  const doc = JSON.parse(read(`ofp/${file}`))
  const found = roomOutline(doc.rooms.find(r => r.id === roomId), doc)
  assert(found.ring, `${roomId}: no outline (${found.reason})`)
  return Math.abs(ringArea(found.ring))
}
const within1pct = (got, want, what) => assert(Math.abs(got - want) <= 0.01 * want, `${what}: ${got.toFixed(4)} m², expected ${want} within 1%`)

test('room outline: example 02\'s kitchen and living room come out at 10.4 and 13.6 m²', () => {
  within1pct(outlineArea('02-open-plan-flat.json', 'room-kitchen'), 10.4, 'kitchen')
  within1pct(outlineArea('02-open-plan-flat.json', 'room-living'), 13.6, 'living room')
})

test('room outline: example 01\'s matches its derived polygon', () => {
  const doc = JSON.parse(read('ofp/01-single-room.json'))
  within1pct(outlineArea('01-single-room.json', 'room-1'), Math.abs(ringArea(doc.rooms[0].derived.polygon.outer)), 'bedroom')
})

test('room outline: a room whose walls leave a gap is not written, and is noted', () => {
  const { xml, notes } = toSh3d(JSON.parse(read('ofp/wall-gap.json')))
  assert(!/<room/.test(xml), 'a room was written')
  assert(notes.some(n => /room room-open: .*not enclosed.*not written/.test(n)), `no note: ${notes.join(' | ')}`)
})

test('room outline: a point inside a wall finds no outline', () => {
  const doc = JSON.parse(read('ofp/01-single-room.json'))
  assertEqual(roomOutline({ id: 'r', point: [2, -0.15] }, doc), { reason: 'its point is inside a wall' }, 'result')
})

test('room outline: a diagonal separator gives two rooms, not one', () => {
  const doc = JSON.parse(read('ofp/diagonal-separator.json'))
  const rooms = parseXml(toSh3d(doc).xml).children[0].children.filter(c => c.name === 'room')
  assertEqual(rooms.map(r => r.attrs.name), ['East', 'West'], 'rooms written')
  for (const r of rooms) {
    const area = Math.abs(ringArea(r.children.filter(c => c.name === 'point').map(p => [+p.attrs.x, +p.attrs.y]))) / 10000
    within1pct(area, 8, r.attrs.name)
  }
})

// ---- consistency: writer and reader agree over every committed fixture ----

const consistency = (args, env = {}) => {
  const { OFP_SH3D_TEST_FLIP_SASH, ...clean } = process.env
  return spawnSync(process.execPath, [join(ROOT, 'scripts/consistency.mjs'), ...args], { env: { ...clean, ...env }, encoding: 'utf8' })
}

test('consistency: every fixture agrees with itself after a trip through Sweet Home 3D', () => {
  const r = consistency([])
  assertEqual(r.status, 0, `exit status\n${r.stdout}${r.stderr}`)
  const agree = r.stdout.match(/^(\d+) agree, 0 differ$/m)
  const expected = ofpFixtures().length + readdirSync(join(FIXTURES, 'sh3d')).filter(n => /\.(xml|sh3d)$/.test(n)).length
  assert(agree && +agree[1] === expected, `expected ${expected} pairs to agree:\n${r.stdout}`)
})

test('consistency: a writer that puts every leaf on the wrong side fails it', () => {
  const r = consistency([], { OFP_SH3D_TEST_FLIP_SASH: '1' })
  assertEqual(r.status, 1, `exit status\n${r.stdout}${r.stderr}`)
  assert(/swingSide/.test(r.stdout), 'no swingSide difference reported')
})

test('consistency: a missing or empty input folder did not run', () => {
  assertEqual(consistency(['--ofp', join(FIXTURES, 'no-such-folder')]).status, 2, 'missing folder')
  assertEqual(consistency(['--sh3d', join(FIXTURES, 'invalid')]).status, 2, 'folder with no SH3D inputs')
})

// ---- guards ----

// The files this folder would publish: git's tracked files and any new file
// git does not ignore, or, outside a git checkout, every file except local/.
function publishedFiles () {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'], { cwd: ROOT, encoding: 'utf8' })
  if (r.status === 0) return { files: r.stdout.split('\0').filter(f => f && existsSync(join(ROOT, f))), how: 'git ls-files' }
  const files = []
  ;(function walk (dir) {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name
      if (e.isDirectory()) { if (rel !== 'local' && e.name !== 'node_modules') walk(rel) } else files.push(rel)
    }
  })('')
  return { files, how: 'a walk of the folder' }
}
export { publishedFiles }

test('guard: no published file carries a marker of Sweet Home 3D\'s demo homes', () => {
  const { files } = publishedFiles()
  assert(files.length > 20, `only ${files.length} files found to check`)
  assert(files.some(f => f.endsWith('.sh3d')), 'no .sh3d among the files checked')
  const found = files.flatMap(f => scan(f, readFileSync(join(ROOT, f))))
  assertEqual(found, [], 'markers found')
})

test('guard: the marker scan finds a marker in text, in a file name and inside a zip', () => {
  const marker = MARKERS[0]
  assertEqual(scan('a.txt', Buffer.from(`by ${marker.toUpperCase()}`)).length, 1, 'in text')
  assertEqual(scan(`${MARKERS[9]}.json`, Buffer.from('{}')).length, 1, 'in a name')
  assertEqual(scan('x.sh3d', writeZip([{ name: 'Home.xml', data: `<property value='${MARKERS.at(-1)}'/>` }])).length, 1, 'inside a zip')
  assertEqual(scan('clean.txt', Buffer.from('studios and apartments')).length, 0, 'whole words only')
})

test('guard: local/ is ignored', () => {
  const r = spawnSync('git', ['check-ignore', '-q', 'local/anything'], { cwd: ROOT })
  if (r.status === 0) return // ignored
  assert(r.status !== 1, 'git does not ignore local/')
  // not a git checkout, or no git: the folder's own .gitignore must say so
  assert(/^local\/$/m.test(readFileSync(join(ROOT, '.gitignore'), 'utf8')), 'not a git checkout, and .gitignore has no "local/" line')
})

test('README: every demo output in the manifest has a row in the "Opened in Sweet Home 3D" table', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
  const manifest = JSON.parse(readFileSync(join(ROOT, 'demo/manifest.json'), 'utf8'))
  assert(manifest.outputs.length === 3, `manifest lists ${manifest.outputs.length} outputs`)
  assert(!manifest.outputs.some(o => o.example.startsWith('04-')) && !existsSync(join(ROOT, 'demo/from-ofp/04-basic-shed-base.sh3d')) && !readme.includes('demo/from-ofp/04-'), 'example 04 is test only, not a demo')
  for (const o of manifest.outputs) {
    const row = readme.split('\n').find(l => l.startsWith('|') && l.includes(`\`demo/${o.sh3d}\``))
    assert(row, `no README row for demo/${o.sh3d}`)
    if (!o.openedInApp) assert(/\| not yet \|/.test(row), `README row for demo/${o.sh3d} does not say "not yet"`)
  }
})

// ---- corners, attached labels, and other fixes ----

const homeOf = xml => parseXml(xml).children.find(c => c.name === 'home')

for (const name of ofpFixtures()) {
  test(`corners: ${name}: the ends of every pair of joined walls meet`, () => {
    const walls = new Map(homeOf(toSh3d(JSON.parse(read(`ofp/${name}`))).xml).children.filter(c => c.name === 'wall').map(w => [w.attrs.id, w.attrs]))
    for (const [id, w] of walls) {
      for (const at of ['Start', 'End']) {
        const other = walls.get(w[`wallAt${at}`])
        if (!other) continue
        const theirs = other.wallAtStart === id ? 'Start' : 'End'
        const d = Math.hypot(+w[`x${at}`] - +other[`x${theirs}`], +w[`y${at}`] - +other[`y${theirs}`])
        assert(d < 1e-3, `${id} ${at.toLowerCase()} and ${other.id} ${theirs.toLowerCase()} are ${d.toFixed(2)} cm apart`)
      }
    }
  })
}

test('corners: example 01\'s walls keep their faces on OFP\'s corners', () => {
  const walls = homeOf(toSh3d(JSON.parse(read('ofp/01-single-room.json'))).xml).children.filter(c => c.name === 'wall')
  const east = walls.find(w => w.attrs.id === 'w-east').attrs
  // centre line x 415, 30 thick: inner face at 400 cm; it runs between the
  // centre lines of the south and north walls (y 15 and -315 on screen)
  assertEqual([east.xStart, east.yStart, east.xEnd, east.yEnd, east.thickness], ['415.0', '15.0', '415.0', '-315.0', '30.0'], 'w-east')
})

test('corners: a nearly parallel join is left as it is, and noted', () => {
  const doc = { openfloorplan: '0.0.1', metadata: { name: 'Nearly parallel' }, walls: [
    { id: 'a', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.2, connections: [{ at: 'end', to: 'b', toEnd: 'start' }] },
    { id: 'b', start: [4, 0], end: [8, 0.05], leftWidth: 0.1, rightWidth: 0.1 }
  ] }
  const { xml, notes } = toSh3d(doc)
  const [a, b] = homeOf(xml).children.filter(c => c.name === 'wall').map(w => w.attrs)
  assertEqual([a.xEnd, a.yEnd, b.xStart, b.yStart], ['400.0', '10.0', '400.0', '0.0'], 'ends unmoved')
  assert(notes.some(n => /corner ends left apart.*a:end b:start/.test(n)), `no note: ${notes.join(' | ')}`)
  assertEqual(compare(normalise(doc), normalise(viaSh3d(doc))), [], 'round trip')
})

test('corners: the published drawing read back from example 01 has w-east\'s inner face at 4.0 m', () => {
  const svg = readFileSync(join(ROOT, 'demo/from-ofp/01-single-room.from-sh3d.svg'), 'utf8')
  const g = svg.slice(svg.indexOf('data-ofp-id="w-east"'))
  const d = /\sd="([^"]+)"/.exec(g)[1]
  const xs = [...d.matchAll(/[ML](-?[\d.]+)[ ,]/g)].map(m => +m[1])
  assert(xs.length >= 4, `no outline in ${d}`)
  assert(Math.abs(Math.min(...xs) - 4.0) < 1e-6 && Math.abs(Math.max(...xs) - 4.3) < 1e-6, `w-east spans x ${Math.min(...xs)}..${Math.max(...xs)}, not 4.0..4.3`)
  for (const n of ['01-single-room', '02-open-plan-flat', '03-two-level-house']) {
    assert(!/repaired: .*joined ends meet/.test(readFileSync(join(ROOT, `demo/from-ofp/${n}.notes.txt`), 'utf8')), `${n}: the renderer still moves wall ends`)
  }
})

const twoLevels = () => ({ openfloorplan: '0.0.1', metadata: { name: 'Two levels' },
  levels: [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 2.7 }],
  walls: [{ id: 'w', level: 'f', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }],
  areas: [{ id: 'r1', level: 'f', polygon: { outer: [[0, 0], [4, 0], [4, 3], [0, 3]] } }],
  labels: [{ id: 'lb', text: 'Upstairs', size: 0.2, attachment: { element: 'r1', offset: [0, 0.5] } }] })

test('labels: an attached label goes on its element\'s level, in the writer and the normaliser', () => {
  const doc = twoLevels()
  const label = homeOf(toSh3d(doc).xml).children.find(c => c.name === 'label')
  assertEqual(label.attrs.level, 'f', 'written level')
  assertEqual(normalise(doc).out.labels.lb.level, 1, 'normalised level index')
  assertEqual(compare(normalise(doc), normalise(viaSh3d(doc))), [], 'round trip')
})

test('items: a hosted item whose wall is missing does not crash the writer', () => {
  const doc = twoLevels()
  doc.items = [{ id: 'rad', type: 'radiator', width: 1, depth: 0.1, host: { wall: 'gone', position: 1, face: 'left' }, derived: { position: [1, 0.2], rotation: 0 } }]
  const { xml, notes } = toSh3d(doc)
  assert(/<pieceOfFurniture id='rad' level='g'/.test(xml), 'item not written on the lowest level')
  assert(notes.some(n => /item rad: its host wall gone is missing/.test(n)), 'no note')
})

test('models: a door hinged on the back face has its leaf at the back', () => {
  const leaf = parts(parseObj(models.door({ back: true }))).at(-1)
  assert(leaf[5] < 0.5, `leaf spans z ${leaf[2]}..${leaf[5]}`)
  const { xml, entries } = toSh3d(JSON.parse(read('ofp/01-single-room.json'))) // door-1 swings to the left: the back
  assert(/<doorOrWindow id='door-1'[^>]* model='door-back\.obj'/.test(xml), 'door-1 does not use the back-leaf model')
  assert(entries.some(e => e.name === 'door-back.obj'), 'no door-back.obj entry')
})

// the order of <home>'s children in the DTD
const HOME_ORDER = ['property', 'furnitureVisibleProperty', 'environment', 'backgroundImage', 'print', 'compass', 'camera|observerCamera', 'level', 'pieceOfFurniture|doorOrWindow|furnitureGroup|light|shelfUnit', 'wall', 'room', 'polyline', 'dimensionLine', 'label']
const rank = name => HOME_ORDER.findIndex(g => g.split('|').includes(name))
const inDtdOrder = xml => homeOf(xml).children.map(c => c.name).every((n, i, all) => i === 0 || rank(all[i - 1]) <= rank(n))

test('fixtures: every hand-written Sweet Home 3D file, and every file written, lists elements in the DTD\'s order', () => {
  for (const n of readdirSync(join(FIXTURES, 'sh3d')).filter(n => n.endsWith('.xml'))) assert(inDtdOrder(read(`sh3d/${n}`)), `${n} is out of order`)
  assert(inDtdOrder(readZip(readFileSync(join(FIXTURES, 'sh3d/ofp-test-1.sh3d'))).get('Home.xml').toString('utf8')), 'ofp-test-1.sh3d is out of order')
  for (const n of ofpFixtures()) assert(inDtdOrder(toSh3d(JSON.parse(read(`ofp/${n}`))).xml), `written ${n} is out of order`)
  assert(!inDtdOrder("<home><wall id='w'/><pieceOfFurniture name='x'/></home>"), 'the order check passes a bad order')
})

test('guard: a new file git does not yet track is checked too', () => {
  const name = 'guard-probe-untracked.txt'
  writeFileSync(join(ROOT, name), 'probe')
  try {
    assert(publishedFiles().files.includes(name), 'an untracked file is not listed')
  } finally {
    rmSync(join(ROOT, name))
  }
})

// ---- what the app showed: levels, frames, glazing, worktops ----

test('levels: a file with levels names its lowest level as the one selected', () => {
  for (const name of ofpFixtures()) {
    const doc = JSON.parse(read(`ofp/${name}`))
    const home = homeOf(toSh3d(doc).xml)
    const levelEls = home.children.filter(c => c.name === 'level')
    if (!levelEls.length) { assertEqual(home.attrs.selectedLevel, undefined, `${name}: selectedLevel with no levels`); continue }
    assertEqual(home.attrs.selectedLevel, levelEls[0].attrs.id, `${name}: selectedLevel`)
    for (const c of home.children) if (['wall', 'room', 'pieceOfFurniture', 'doorOrWindow', 'polyline', 'dimensionLine', 'label'].includes(c.name)) assert(c.attrs.level, `${name}: <${c.name} id='${c.attrs.id}'> has no level`)
  }
})

test('levels: elevationIndex orders only the levels that share an elevation', () => {
  const doc = { openfloorplan: '0.0.1', metadata: { name: 'Levels' }, levels: [{ id: 'a', elevation: 0 }, { id: 'b', elevation: 2.6 }, { id: 'c', elevation: 5.2 }, { id: 'd', elevation: 5.2 }] }
  assertEqual(homeOf(toSh3d(doc).xml).children.filter(c => c.name === 'level').map(l => l.attrs.elevationIndex), ['0', '0', '0', '1'], 'elevationIndex')
})

test('openings: every door and window frame reaches past its hole, so no frame face lies in a reveal or a wall face', () => {
  for (const name of ofpFixtures()) {
    for (const p of homeOf(toSh3d(JSON.parse(read(`ofp/${name}`))).xml).children.filter(c => c.name === 'doorOrWindow')) {
      const a = Object.fromEntries(Object.entries(p.attrs).map(([k, v]) => [k, +v]))
      assert(a.wallLeft > 0 && a.wallLeft + a.wallWidth < 1, `${name} ${p.attrs.id}: frame does not reach past the jambs`)
      assert(a.wallTop > 0 && a.wallTop + a.wallHeight <= 1, `${name} ${p.attrs.id}: frame does not reach above the head`)
      assert(a.wallDistance > 0 && a.wallDistance + a.wallThickness < 1, `${name} ${p.attrs.id}: frame does not stand proud of both wall faces`)
    }
  }
})

test('models: the window pane is glass Sweet Home 3D draws transparent, named as its own panes are', () => {
  const obj = models.window()
  assert(new RegExp(`^g ${models.WINDOW_PANE}`, 'm').test(obj), 'no pane group named for Sweet Home 3D')
  // as Sweet Home 3D's own windows: built-in material names, no material file
  assert(!/^mtllib/m.test(obj), 'names a material file, which a re-save drops')
  const afterPane = obj.slice(obj.indexOf(`g ${models.WINDOW_PANE}`))
  assert(/^usemtl flltgrey$/m.test(afterPane), 'pane does not use the built-in flltgrey')
  const { entries } = toSh3d(JSON.parse(read('ofp/02-open-plan-flat.json')))
  assert(entries.every(e => !e.name.endsWith('.mtl')), 'a material file in the .sh3d')
  const leaf = parts(parseObj(models.door())).at(-1), frame = parts(parseObj(models.door()))[0]
  assert(leaf[0] > frame[3], 'the leaf touches the jamb')
})

test('worktops: a unit under a worktop stops at its underside', () => {
  const home = homeOf(toSh3d(JSON.parse(read('ofp/02-open-plan-flat.json'))).xml)
  const h = id => home.children.find(c => c.attrs.id === id).attrs.height
  assertEqual([h('cab-1'), h('sink-1'), h('fridge-1'), h('worktop-1')], ['87.0', '87.0', '180.0', '3.0'], 'heights')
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
