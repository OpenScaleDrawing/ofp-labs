// npm test: everything that runs from a clean clone, with no environment
// variables and nothing installed. OFP schema validation needs an
// OpenFloorPlan checkout and is `npm run validate`'s job.
//
// Exit: 0 every test ran and passed; 1 a test failed; 2 no tests ran.

import { readFileSync, readdirSync, writeFileSync, rmSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { convert, convert as toOfp, counts, itemType, serialiseOfp } from '../src/sh3d-to-ofp.mjs'
import { parseCatalogue } from '../scripts/catalogue-check.mjs'
import { normalise, compare } from '../src/normalise.mjs'
import { roomOutline } from '../src/room-outline.mjs'
import { scan, MARKERS } from './guard.mjs'
import { ringArea, ringTouchesItself, worktopPieces } from '../src/geometry.mjs'
import { isZip, readZip, writeZip } from '../bin/zip.mjs'
import { PIECES, STAIRCASE_CLIMB, HINGED } from '../src/catalogue.mjs'
import { convert as toSh3d, FORMAT_VERSION, FRAME } from '../src/ofp-to-sh3d.mjs'
import { parseXml } from '../src/xml.mjs'
import { readSh3d, listZip, embeddedEntry, isHomeXml, crc32 as webCrc32, NotSh3d, OldSh3d, Damaged, TooLarge, MAX_HOME_BYTES, INFLATE_SLICE } from '../src/read-sh3d.mjs'
import { crc32 as nodeCrc32, deflateRawSync } from 'node:zlib'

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

// ---- reading .sh3d with web platform APIs only ----

// A zip built by hand, so each case can make one thing wrong. Each entry:
// { name, data, method (8 deflate, 0 stored), flags, crc, size, extra, and,
// in the central directory only, localAt, nameLength, packedSize }. The zip:
// { zip64Locator (a locator pointing nowhere), zip64 (a valid zip64 end
// record and locator, the end record's fields set to their zip64 markers),
// comment, end: { disk, count, cdSize } overrides, zip64RecordAt (a locator
// naming that offset for its zip64 end record) }.
function zipOf (entries, { zip64Locator = false, zip64 = false, zip64RecordAt, comment = '', end: endOver = {} } = {}) {
  const locals = [], centrals = []
  let offset = 0
  for (const e of entries) {
    const raw = Buffer.from(e.data ?? '')
    const method = e.method ?? 8
    const packed = method === 8 ? deflateRawSync(raw) : raw
    const name = Buffer.from(e.name)
    const extra = e.extra ?? Buffer.alloc(0)
    const crc = e.crc ?? nodeCrc32(raw), size = e.size ?? raw.length
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(e.flags ?? 0, 6); local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(e.flags ?? 0, 8); central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(e.packedSize ?? packed.length, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(e.nameLength ?? name.length, 28); central.writeUInt16LE(extra.length, 30)
    central.writeUInt32LE(e.localAt ?? offset, 42)
    locals.push(local, name, packed)
    centrals.push(central, name, extra)
    offset += 30 + name.length + packed.length
  }
  const dir = Buffer.concat(centrals)
  const parts = []
  if (zip64) {
    const record = Buffer.alloc(56)
    record.writeUInt32LE(0x06064b50, 0); record.writeBigUInt64LE(44n, 4); record.writeUInt16LE(45, 12); record.writeUInt16LE(45, 14)
    record.writeBigUInt64LE(BigInt(entries.length), 24); record.writeBigUInt64LE(BigInt(entries.length), 32)
    record.writeBigUInt64LE(BigInt(dir.length), 40); record.writeBigUInt64LE(BigInt(offset), 48)
    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0); locator.writeBigUInt64LE(BigInt(offset + dir.length), 8); locator.writeUInt32LE(1, 16)
    parts.push(record, locator)
  } else if (zip64Locator || zip64RecordAt !== undefined) {
    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0)
    if (zip64RecordAt !== undefined) locator.writeBigUInt64LE(zip64RecordAt, 8)
    parts.push(locator)
  }
  const note = Buffer.from(comment, 'latin1')
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(endOver.disk ?? 0, 4)
  end.writeUInt16LE(zip64 ? 0xffff : endOver.count ?? entries.length, 8); end.writeUInt16LE(zip64 ? 0xffff : endOver.count ?? entries.length, 10)
  end.writeUInt32LE(zip64 ? 0xffffffff : endOver.cdSize ?? dir.length, 12); end.writeUInt32LE(zip64 ? 0xffffffff : offset, 16)
  end.writeUInt16LE(note.length, 20)
  return Buffer.concat([...locals, dir, ...parts, end, note])
}

const HOME_TEXT = "<?xml version='1.0'?>\n<home version='7000'><wall id='w' xStart='0' yStart='0' xEnd='100' yEnd='0' thickness='10'/></home>\n"

async function refusal (promise) {
  try { await promise } catch (e) { return e }
  return null
}

// Counts the bytes the reader takes from the inflater's readable side,
// pulling only when asked, so the count is what the reader read.
async function withCountingInflater (fn) {
  const Real = globalThis.DecompressionStream
  const seen = { bytes: 0, chunk: 0, made: 0 }
  globalThis.DecompressionStream = class {
    constructor (format) {
      const ds = new Real(format)
      seen.made++
      this.writable = ds.writable
      const inner = ds.readable.getReader()
      this.readable = new ReadableStream({
        async pull (c) {
          const r = await inner.read()
          if (r.done) return c.close()
          seen.bytes += r.value.length
          seen.chunk = Math.max(seen.chunk, r.value.length)
          c.enqueue(r.value)
        },
        cancel (why) { return inner.cancel(why) }
      }, { highWaterMark: 0 })
    }
  }
  try { return await fn(seen) } finally { globalThis.DecompressionStream = Real }
}

test('read .sh3d: the PowerShell-made fixture gives its Home.xml and 1 embedded file', async () => {
  const { xml, embedded } = await readSh3d(new Uint8Array(readFileSync(join(FIXTURES, 'sh3d/ofp-test-1.sh3d'))))
  assertEqual(xml, read('sh3d/ofp-test-1.xml'), 'Home.xml')
  assertEqual(embedded, 1, 'embedded')
})

test('read .sh3d: takes an ArrayBuffer as well as bytes', async () => {
  const b = zipOf([{ name: 'Home.xml', data: HOME_TEXT }])
  const { xml } = await readSh3d(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))
  assertEqual(xml, HOME_TEXT, 'Home.xml')
})

test('read .sh3d: a stored Home.xml is read', async () => {
  assertEqual((await readSh3d(zipOf([{ name: 'Home.xml', data: HOME_TEXT, method: 0 }]))).xml, HOME_TEXT, 'stored')
})

test('read .sh3d: a bare Home.xml is read; other XML and other bytes are not Sweet Home 3D', async () => {
  assertEqual(await readSh3d(Buffer.from(HOME_TEXT)), { xml: HOME_TEXT, embedded: 0 }, 'bare Home.xml')
  const doctype = "\uFEFF<?xml version='1.0'?><!-- c --><!DOCTYPE home [<!ELEMENT home ANY>]>\n<home/>"
  assertEqual((await readSh3d(Buffer.from(doctype))).embedded, 0, 'BOM, comment and DOCTYPE before <home>')
  for (const text of ['<?xml version="1.0"?><nothome/>', '<homes/>', '{"openfloorplan":"0.0.1"}', '']) {
    assert((await refusal(readSh3d(Buffer.from(text)))) instanceof NotSh3d, `${JSON.stringify(text)} is not Sweet Home 3D`)
  }
})

test('read .sh3d: the embedded count leaves out Home.xml, Home, ContentDigests and directories, as the command line does', async () => {
  const zip = zipOf([
    { name: 'Home.xml', data: HOME_TEXT }, { name: 'Home', data: 'serialised' }, { name: 'ContentDigests', data: 'x' },
    { name: 'models/', data: '' }, { name: 'models/0', data: 'a' }, { name: 'models/1', data: 'b' }, { name: '2', data: 'c' }
  ])
  assertEqual((await readSh3d(zip)).embedded, 3, 'embedded')
  const { readHomeXml } = await import('../bin/sh3d-to-ofp.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'read-sh3d-'))
  try {
    writeFileSync(join(dir, 'a.sh3d'), zip)
    assertEqual(readHomeXml(join(dir, 'a.sh3d')).notes, ['3 embedded files (models, textures, icons) not carried'], 'the command line\'s count')
  } finally { rmSync(dir, { recursive: true, force: true }) }
  assertEqual(embeddedEntry(3), { kind: 'lost', fileLevel: true, text: '3 embedded files (models, textures, icons) not carried' }, 'entry')
  assertEqual(embeddedEntry(0), null, 'no entry for none')
})

test('read .sh3d: marks: Home only is old, a.txt is not Sweet Home 3D, an OFP package is not Sweet Home 3D', async () => {
  assert((await refusal(readSh3d(zipOf([{ name: 'Home', data: 'serialised' }, { name: '0', data: 'm' }])))) instanceof OldSh3d, 'Home only')
  assert((await refusal(readSh3d(zipOf([{ name: 'a.txt', data: 'hello' }])))) instanceof NotSh3d, 'a.txt')
  assert((await refusal(readSh3d(zipOf([{ name: 'plan.ofp.json', data: '{}' }])))) instanceof NotSh3d, 'an OFP package')
  assert((await refusal(readSh3d(zipOf([{ name: 'home.xml', data: HOME_TEXT }])))) instanceof NotSh3d, 'names are compared exactly')
  assertEqual(listZip(zipOf([{ name: 'plan.ofp.json', data: '{}' }])).map(e => Buffer.from(e.name).toString()), ['plan.ofp.json'], 'listZip gives the names, for the caller\'s own marks')
})

test('read .sh3d: damage is refused: a CRC mismatch, zip64, encryption, a cut-short zip, a wrong size, an unknown method', async () => {
  const cases = {
    'a CRC mismatch': zipOf([{ name: 'Home.xml', data: HOME_TEXT, crc: (nodeCrc32(Buffer.from(HOME_TEXT)) ^ 1) >>> 0 }]),
    'zip64 sizes': zipOf([{ name: 'Home.xml', data: HOME_TEXT, size: 0xffffffff }]),
    'a zip64 extra field': zipOf([{ name: 'Home.xml', data: HOME_TEXT, extra: Buffer.from([1, 0, 0, 0]) }]),
    'a zip64 end locator': zipOf([{ name: 'Home.xml', data: HOME_TEXT }], { zip64Locator: true }),
    'an encrypted entry': zipOf([{ name: 'Home.xml', data: HOME_TEXT }, { name: '0', data: 'm', flags: 1 }]),
    'a wrong declared size': zipOf([{ name: 'Home.xml', data: HOME_TEXT, size: HOME_TEXT.length - 1 }]),
    'an unknown method': zipOf([{ name: 'Home.xml', data: HOME_TEXT, method: 12 }]),
    'no end record': zipOf([{ name: 'Home.xml', data: HOME_TEXT }]).subarray(0, 60)
  }
  for (const [what, bytes] of Object.entries(cases)) {
    const e = await refusal(readSh3d(bytes))
    assert(e instanceof Damaged, `${what}: expected Damaged, got ${e?.name ?? 'no error'}`)
  }
  const good = zipOf([{ name: 'Home.xml', data: HOME_TEXT }])
  const at = 30 + 'Home.xml'.length + 2
  const flipped = Buffer.from(good); flipped[at] ^= 0xff
  const e = await refusal(readSh3d(flipped))
  assert(e instanceof Damaged, `a corrupted deflate stream: got ${e?.name ?? 'no error'}`)
})

test('read .sh3d: the CRC-32 agrees with node:zlib', () => {
  for (const s of ['', 'a', HOME_TEXT, 'x'.repeat(100000)]) assertEqual(webCrc32(Buffer.from(s)), nodeCrc32(Buffer.from(s)), `crc of ${s.length} bytes`)
})

test('read .sh3d: the cap stops inflating: deflated over the cap, and a lying declared size', async () => {
  const cap = 1_000_000
  const big = 'x'.repeat(5_000_000)
  for (const [what, entry] of [['deflated over the cap', { name: 'Home.xml', data: big }], ['a lying declared size', { name: 'Home.xml', data: big, size: 1000 }]]) {
    await withCountingInflater(async seen => {
      const e = await refusal(readSh3d(zipOf([entry]), { maxHomeBytes: cap }))
      assert(e instanceof TooLarge, `${what}: expected TooLarge, got ${e?.name ?? 'no error'}`)
      assert(seen.bytes <= cap + seen.chunk, `${what}: read ${seen.bytes} bytes, cap ${cap}, largest chunk ${seen.chunk}`)
      // an honest declared size over the cap is refused before inflating; a
      // lying one is caught while inflating, and must have been inflated
      if (entry.size !== undefined) assert(seen.made === 1 && seen.bytes > cap, `${what}: precondition: inflating reached the cap (read ${seen.bytes})`)
      else assertEqual(seen.made, 0, `${what}: inflated although the declared size is over the cap`)
    })
  }
})

test('read .sh3d: a stored entry over the cap is refused without inflating', async () => {
  await withCountingInflater(async seen => {
    const e = await refusal(readSh3d(zipOf([{ name: 'Home.xml', data: 'x'.repeat(2000), method: 0, size: 10 }]), { maxHomeBytes: 1000 }))
    assert(e instanceof TooLarge, `expected TooLarge, got ${e?.name ?? 'no error'}`)
    assertEqual(seen.made, 0, 'the inflater ran')
  })
  assert((await refusal(readSh3d(Buffer.from(HOME_TEXT), { maxHomeBytes: 10 }))) instanceof TooLarge, 'a bare Home.xml over the cap')
})

test('read .sh3d: the default cap is 20,000,000 bytes: exactly that is read, one more is refused', async () => {
  assertEqual(MAX_HOME_BYTES, 20_000_000, 'default')
  const head = "<?xml version='1.0'?><home>", tail = '</home>'
  const at = n => head + ' '.repeat(n - head.length - tail.length) + tail
  const ok = await readSh3d(zipOf([{ name: 'Home.xml', data: at(20_000_000) }]))
  assertEqual(ok.xml.length, 20_000_000, 'at the cap')
  await withCountingInflater(async seen => {
    const e = await refusal(readSh3d(zipOf([{ name: 'Home.xml', data: at(20_000_001), size: 1000 }])))
    assert(e instanceof TooLarge, `one over: expected TooLarge, got ${e?.name ?? 'no error'}`)
    assert(seen.bytes <= 20_000_000 + seen.chunk, `read ${seen.bytes}`)
  })
})

// ---- report entries ----

const KINDS = new Set(['lost', 'changed', 'appOnly', 'info'])
function entryProblems (entries) {
  const problems = []
  for (const e of entries) {
    const at = JSON.stringify(e)
    if (!KINDS.has(e.kind)) problems.push(`kind: ${at}`)
    if (typeof e.text !== 'string' || !e.text) problems.push(`text: ${at}`)
    if ((e.fileLevel === true) === (typeof e.elementId === 'string')) problems.push(`exactly one of elementId and fileLevel: ${at}`)
    if ((e.kind === 'appOnly') !== (e.app === 'sweethome3d')) problems.push(`app: ${at}`)
    for (const k of Object.keys(e)) if (!['kind', 'app', 'elementId', 'fileLevel', 'text', 'group', 'key'].includes(k)) problems.push(`field ${k}: ${at}`)
  }
  return problems
}

test('entries: every fixture, both ways, gives well-formed entries, complete: false and no warnings', () => {
  let n = 0
  for (const f of readdirSync(join(FIXTURES, 'sh3d')).filter(n => n.endsWith('.xml'))) {
    const r = convert(read(`sh3d/${f}`))
    assertEqual(entryProblems(r.entries), [], `${f} -> ofp`)
    assertEqual([r.complete, r.warnings], [false, []], `${f} -> ofp: complete and warnings`)
    const back = toSh3d(r.ofp)
    assertEqual(entryProblems(back.entries), [], `${f} -> ofp -> sh3d`)
    n += r.entries.length + back.entries.length
  }
  for (const f of readdirSync(join(FIXTURES, 'ofp'))) {
    const r = toSh3d(JSON.parse(read(`ofp/${f}`)))
    assertEqual(entryProblems(r.entries), [], `${f} -> sh3d`)
    assertEqual([r.complete, r.warnings], [false, []], `${f} -> sh3d: complete and warnings`)
    n += r.entries.length
  }
  assert(n > 50, `precondition: only ${n} entries in all`)
})

// Every note has its entries, and every entry but the appOnly ones comes
// from a note: a note is one entry with its own text; a "what: a, b" note is
// one entry per element (a corner pair "a:end b:start" one per wall), grouped
// under what.
export function notesMatchEntries (notes, entries) {
  const left = entries.filter(e => e.kind !== 'appOnly')
  const take = (pred, why) => {
    const i = left.findIndex(pred)
    if (i < 0) throw new Error(`no entry for ${why}`)
    left.splice(i, 1)
  }
  for (const line of notes) {
    if (left.some(e => e.text === line)) { take(e => e.text === line, `"${line}"`); continue }
    const groups = new Set(left.map(e => e.group).filter(Boolean))
    const head = g => (line.startsWith(`${g}: `) ? `${g}: ` : undefined)
    const what = [...groups].find(head)
    if (!what) throw new Error(`no entry for "${line}"`)
    for (const item of line.slice(head(what).length).split(', ')) {
      if (/^\S+:(start|end) \S+:(start|end)$/.test(item)) for (const end of item.split(' ')) take(e => e.group === what && e.elementId === end.replace(/:(start|end)$/, ''), `${line}: ${end}`)
      else take(e => e.group === what && e.elementId === item.replace(/ \(.*\)$/, ''), `${line}: ${item}`)
    }
  }
  if (left.length) throw new Error(`entries with no note: ${left.map(e => JSON.stringify(e)).join(' | ')}`)
}

const COUNTED = { openfloorplan: '0.0.1', metadata: { description: 'd' }, displayUnits: 'mm', walls: [
  { id: 'a', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'b', toEnd: 'start' }, { at: 'start', to: 'sep' }] },
  { id: 'b', start: [4, 0], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1 },
  { id: 'c', start: [2, 3], end: [2, 0.1], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'a' }] },
  { id: 'd', start: [8, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'b', toEnd: 'start' }] },
  { id: 'p', start: [0, 10], end: [4, 10], leftWidth: 0, rightWidth: 0.2, connections: [{ at: 'end', to: 'q', toEnd: 'start' }] },
  { id: 'q', start: [4, 10], end: [8, 10.05], leftWidth: 0.1, rightWidth: 0.1 }
] }

test('entries: every note has its entries, both ways, and every entry a note', () => {
  let n = 0
  for (const f of readdirSync(join(FIXTURES, 'sh3d')).filter(n => n.endsWith('.xml'))) {
    const r = convert(read(`sh3d/${f}`))
    notesMatchEntries(r.notes, r.entries)
    const back = toSh3d(r.ofp)
    notesMatchEntries(back.notes, back.entries)
    n += r.notes.length + back.notes.length
  }
  const docs = readdirSync(join(FIXTURES, 'ofp')).map(f => JSON.parse(read(`ofp/${f}`)))
  const trimmed = JSON.parse(read('ofp/02-open-plan-flat.json'))
  trimmed.items.find(i => i.id === 'cab-1').height = 1.2
  for (const doc of [...docs, trimmed, COUNTED]) {
    const r = toSh3d(doc)
    notesMatchEntries(r.notes, r.entries)
    n += r.notes.length
  }
  assert(n > 60, `precondition: only ${n} notes`)
})

test('entries: the note check catches a note with no entry, a missing element and an entry with no note', () => {
  const r = toSh3d(JSON.parse(read('ofp/02-open-plan-flat.json')))
  const threw = fn => { try { fn() } catch { return true } return false }
  assert(threw(() => notesMatchEntries([...r.notes, 'something new'], r.entries)), 'a note with no entry')
  const views = r.entries.findIndex(e => e.group === 'Saved views are not kept')
  assert(threw(() => notesMatchEntries(r.notes, r.entries.filter((_, i) => i !== views))), 'a missing element of a list')
  assert(threw(() => notesMatchEntries(r.notes, [...r.entries, { kind: 'lost', fileLevel: true, text: 'stray' }])), 'an entry with no note')
})

// Elements that cannot be placed, each with properties that would otherwise
// be reported: an opening and an item on a missing wall, a shape of a kind
// no one draws, a dimension and a label whose element is missing.
const UNPLACEABLE = { openfloorplan: '0.0.1', walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }],
  openings: [{ id: 'o', wall: 'gone', kind: 'door', position: 1, width: 0.9, tags: ['status:new'], style: { stroke: '#000' } }],
  items: [{ id: 'i', type: 'sofa', position: [1, 1], host: { wall: 'gone', position: 1 }, tags: ['x'], width: 1, depth: 1 }],
  shapes: [{ id: 's', kind: 'blob', tags: ['y'], confidence: 'low', extensions: { foo: { a: 1 } } }],
  dimensions: [{ id: 'd', of: { element: 'gone', edge: 'left' }, offset: 0.2, tags: ['z'] }],
  labels: [{ id: 'l', text: 'hi', size: 0.2, attachment: { element: 'gone' }, tags: ['q'] }] }

test('entries: an element that is not written gets only its lost entry, both ways', () => {
  const r = toSh3d(structuredClone(UNPLACEABLE))
  for (const id of ['o', 'i', 's', 'd', 'l']) assertEqual(r.entries.filter(e => e.elementId === id).map(e => e.kind), ['lost'], `ofp -> sh3d: ${id}`)
  notesMatchEntries(r.notes, r.entries)
  assert(!r.notes.some(n => /^(Tags are not kept|How the element is drawn on plan \(its style\) is not kept): /.test(n)), `a note lists properties of elements not written: ${r.notes.join(' | ')}`)
  const xml = "<home><room id='r' name='Spike'><point x='0' y='0'/><point x='100' y='0'/><point x='200' y='0'/></room><polyline id='p' dashStyle='CUSTOMIZED' startArrowStyle='DELTA'><point x='0' y='0'/><point x='1' y='1'/></polyline></home>"
  const back = convert(xml)
  assertEqual(back.entries.filter(e => e.elementId === 'r').map(e => e.kind), ['lost'], 'sh3d -> ofp: a degenerate room')
  notesMatchEntries(back.notes, back.entries)
})

test('entries: lost names only elements not written; an element written that loses a property is changed', () => {
  const idsIn = xml => {
    const ids = new Set()
    const walk = node => { if (node.attrs?.id) ids.add(node.attrs.id); for (const c of node.children ?? []) walk(c) }
    walk(homeOf(xml))
    return ids
  }
  let lost = 0, changed = 0
  for (const doc of [...readdirSync(join(FIXTURES, 'ofp')).map(f => JSON.parse(read(`ofp/${f}`))), COUNTED, structuredClone(UNPLACEABLE)]) {
    const r = toSh3d(doc)
    const written = idsIn(r.xml)
    for (const e of r.entries.filter(e => e.elementId !== undefined)) {
      if (e.kind === 'lost') { lost++; assert(!written.has(e.elementId), `${e.elementId} is written, but "${e.text}" is lost`) }
      if (e.kind === 'changed') { changed++; assert(written.has(e.elementId), `${e.elementId} is not written, but "${e.text}" is changed`) }
    }
  }
  for (const f of readdirSync(join(FIXTURES, 'sh3d')).filter(n => n.endsWith('.xml'))) {
    const r = convert(read(`sh3d/${f}`))
    const written = new Set(Object.values(r.ofp).filter(Array.isArray).flat().map(e => e?.id))
    for (const e of r.entries.filter(e => e.elementId !== undefined && e.kind !== 'appOnly')) {
      assert(e.kind === 'lost' ? !written.has(e.elementId) : written.has(e.elementId), `${f}: ${e.kind} ${e.elementId}: "${e.text}"`)
    }
  }
  const r = toSh3d(JSON.parse(read('ofp/02-open-plan-flat.json')))
  assertEqual(r.entries.filter(e => ['sep-1', 'view-all'].includes(e.elementId)).map(e => e.kind), ['lost', 'lost'], 'a separator and a view are left out')
  assert(r.entries.some(e => e.group === 'Tags are not kept' && e.kind === 'changed'), 'tags on written elements')
  assert(lost > 0 && changed > 0, `precondition: ${lost} lost, ${changed} changed`)
})

test('entries: lists are split into one entry per element; the file is fileLevel, never an id', () => {
  const r = toSh3d(JSON.parse(read('ofp/02-open-plan-flat.json')))
  assertEqual(r.entries.filter(e => e.group === 'Saved views are not kept').map(e => e.elementId), ['view-all', 'view-empty', 'view-no-appliances'], 'views')
  assertEqual(r.entries.filter(e => e.group === 'What the room is used for is not kept; its name is').map(e => e.elementId), ['room-kitchen', 'room-living'], 'room use')
  assertEqual(r.entries.filter(e => e.group === 'Tags are not kept').length, 9, 'tags')
  assert(r.entries.every(e => !/, /.test(e.elementId ?? '')), 'an elementId holds a list')
  assert(r.entries.some(e => e.fileLevel && /^The units the file prefers/.test(e.text)), 'precondition: a file-level loss')
  assert(r.entries.every(e => e.elementId !== 'file'), 'an entry names "file" as its element')
})

test('entries: count-only notes give one file-level entry each, with the number in the text', () => {
  const doc = { openfloorplan: '0.0.1', walls: [
    { id: 'a', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'b', toEnd: 'start' }, { at: 'start', to: 'sep' }] },
    { id: 'b', start: [4, 0], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1 },
    { id: 'c', start: [2, 3], end: [2, 0.1], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'a' }] },
    { id: 'd', start: [8, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'b', toEnd: 'start' }] }
  ] }
  const { notes, entries } = toSh3d(doc)
  const counted = [/^1 T-junctions, /, /^1 wall connections to room separators /, /^1 corner connections are not kept/]
  for (const re of counted) {
    const hits = entries.filter(e => re.test(e.text))
    assertEqual(hits.map(e => [e.kind, e.fileLevel]), [['lost', true]], `${re}: ${notes.join(' | ')}`)
  }
  assert(entries.every(e => !/^\d+$/.test(e.elementId ?? '')), 'a count became an elementId')
})

test('entries: a suffixed id comes out bare, its suffix in the text', () => {
  const doc = JSON.parse(read('ofp/02-open-plan-flat.json'))
  doc.items.find(i => i.id === 'cab-1').height = 1.2
  const { notes, entries } = toSh3d(doc)
  assert(notes.some(n => /worktop over it: .*cab-1 \(under worktop-1\)/.test(n)), `precondition: the note names cab-1 with its suffix: ${notes.join(' | ')}`)
  const e = entries.find(e => e.elementId === 'cab-1' && /underside/.test(e.text))
  assertEqual(e && [e.kind, e.text], ['changed', 'The item is cut down to the underside of the worktop over it (under worktop-1)'], 'entry')
  assert(entries.every(e => !/[ (]/.test(e.elementId ?? '')), 'an elementId carries a suffix')
})

test('entries: a nearly parallel corner gives one entry for each of its walls', () => {
  const doc = { openfloorplan: '0.0.1', walls: [
    { id: 'a', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.2, connections: [{ at: 'end', to: 'b', toEnd: 'start' }] },
    { id: 'b', start: [4, 0], end: [8, 0.05], leftWidth: 0.1, rightWidth: 0.1 }
  ] }
  assertEqual(toSh3d(doc).entries.filter(e => /^Corner left open: .* \(a:end b:start\)$/.test(e.text)).map(e => [e.kind, e.elementId]), [['changed', 'a'], ['changed', 'b']], 'corner entries')
})

test('entries: the hosted count, the compass note and a renamed id are information', () => {
  const { entries } = convert(read('sh3d/drawing.xml'))
  assertEqual(entries.filter(e => /^openings: |^compass latitude/.test(e.text)).map(e => e.kind), ['info', 'info'], 'sh3d -> ofp')
  const doc = JSON.parse(read('ofp/01-single-room.json'))
  doc.walls[0].id = '1 wall'
  for (const w of doc.walls) for (const c of w.connections ?? []) if (c.to === JSON.parse(read('ofp/01-single-room.json')).walls[0].id) c.to = '1 wall'
  const renamed = toSh3d(doc).entries.filter(e => /^Element "1 wall" is written with the id /.test(e.text))
  assertEqual(renamed.map(e => [e.kind, e.elementId]), [['info', '1 wall']], 'renamed id')
})

test('entries: Sweet Home 3D data kept in OFP is appOnly, per element and per level', () => {
  const { entries } = convert(read('sh3d/levels-stair.xml'))
  const app = entries.filter(e => e.kind === 'appOnly')
  assert(app.some(e => e.elementId === 'lvl0') && app.some(e => e.elementId === 'lvl1'), 'per level')
  assert(app.some(e => e.elementId === 'win1') && app.some(e => e.elementId === 'stair1'), 'per element')
  assertEqual(new Set(app.map(e => e.elementId)).size, app.length, 'one per element')
})

test('entries: a door with no host wall is changed, under its item\'s id', () => {
  const xml = "<home><doorOrWindow id='dw1' name='Door' catalogId='eTeks#door' x='900' y='900' width='90' depth='10' height='210'/></home>"
  const { ofp, entries } = convert(xml)
  assertEqual(ofp.items.map(i => i.id), ['dw1'], 'precondition: written as an item')
  assertEqual(entries.filter(e => /no host wall found/.test(e.text)).map(e => [e.kind, e.elementId]), [['changed', 'dw1']], 'entry')
})

test('commands: the command line writes OFP with serialiseOfp', () => {
  const dir = mkdtempSync(join(tmpdir(), 'serialise-'))
  try {
    const out = join(dir, 'a.ofp.json')
    const r = spawnSync(process.execPath, [join(ROOT, 'bin/sh3d-to-ofp.mjs'), join(FIXTURES, 'sh3d/levels-stair.xml'), '-o', out], { encoding: 'utf8' })
    assertEqual(r.status, 0, r.stderr)
    assertEqual(readFileSync(out, 'utf8'), serialiseOfp(convert(read('sh3d/levels-stair.xml')).ofp), 'bytes')
    assert(serialiseOfp({ a: [1] }) === '{\n "a": [\n  1\n ]\n}\n', 'one-space indent and a final newline')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// ---- src/ runs in a browser, and gives the same output every time ----

// What would stop a module running in a browser, or make its output differ
// from run to run: a Node global (however it is reached), a non-relative or
// computed import, an import leaving the folder, a clock, a timer,
// randomness, or output that depends on the locale.
const NOT_IN_A_BROWSER = [
  [/\bprocess\b/, 'process'], [/\bBuffer\b/, 'Buffer'], [/\brequire\s*\(/, 'require'], [/\b__dirname\b|\b__filename\b/, '__dirname'],
  [/\bimport\s*\(\s*(?!['"])/, 'a computed import'],
  [/\bDate\b/, 'a clock (Date)'], [/\bperformance\b/, 'a clock (performance)'], [/\b(setTimeout|setInterval|setImmediate|queueMicrotask)\b/, 'a timer'],
  [/Math\.random/, 'randomness'], [/getRandomValues|randomUUID/, 'randomness'], [/\bIntl\b|\btoLocale\w*|\blocaleCompare\b/, 'the locale']
]
export function browserProblems (files, root) {
  const problems = []
  for (const [path, text] of files) {
    for (const [re, what] of NOT_IN_A_BROWSER) if (re.test(text)) problems.push(`${path}: ${what}`)
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)) {
      const spec = m[1]
      if (!spec.startsWith('./') && !spec.startsWith('../')) { problems.push(`${path}: imports ${spec}`); continue }
      const target = join(dirname(path), spec)
      if (!target.startsWith(root)) problems.push(`${path}: imports ${spec}, outside ${root}`)
      else if (!existsSync(target)) problems.push(`${path}: imports ${spec}, which is not there`)
    }
  }
  return problems
}
const srcFiles = (dir = join(ROOT, 'src')) => readdirSync(dir, { recursive: true }).filter(n => /\.m?js$/.test(n)).map(n => [join(dir, n), readFileSync(join(dir, n), 'utf8')])

test('browser: nothing in src/ needs Node, imports a package, reads a clock or uses randomness', () => {
  const files = srcFiles()
  assert(files.length >= 9, `precondition: only ${files.length} files in src/`)
  assertEqual(browserProblems(files, join(ROOT, 'src')), [], 'problems')
})

test('browser: the check reads subfolders of src/', () => {
  const root = mkdtempSync(join(tmpdir(), 'src-'))
  try {
    mkdirSync(join(root, 'deeper'))
    writeFileSync(join(root, 'a.mjs'), "import { t } from './deeper/p.mjs'\nexport const u = t\n")
    writeFileSync(join(root, 'deeper', 'p.mjs'), 'export const t = Date.now()\n')
    assertEqual(browserProblems(srcFiles(root), root).map(p => p.slice(root.length + 1)), [`deeper${sep}p.mjs: a clock (Date)`], 'found')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('browser: the check finds each thing it looks for', () => {
  const planted = [
    "import { inflateRawSync } from 'node:zlib'", "import x from 'ajv'", "const y = await import('fs')", "import '../bin/zip.mjs'", "import './nowhere.mjs'",
    'process.env.X', 'Buffer.from(x)', "require('x')", '__dirname', 'new Date()', 'performance.now()', 'Math.random()', 'crypto.getRandomValues(a)',
    'process?.env.X', "typeof process !== 'undefined'", "globalThis['process']", 'const m = await import(name)', 'setTimeout(f, 1)', 'queueMicrotask(f)',
    'new Intl.NumberFormat()', 'n.toLocaleString()', 'a.localeCompare(b)'
  ]
  for (const line of planted) assertEqual(browserProblems([[join(ROOT, 'src', 'planted.mjs'), line]], join(ROOT, 'src')).length, 1, `not caught: ${line}`)
})

test('repeatable: each conversion gives the same bytes and entries twice, and from a fresh module', async () => {
  const fresh = async (name, n) => import(new URL(`../src/${name}?fresh=${n}`, import.meta.url).href)
  const [a, b] = [await fresh('sh3d-to-ofp.mjs', 1), await fresh('sh3d-to-ofp.mjs', 2)]
  const [c, d] = [await fresh('ofp-to-sh3d.mjs', 1), await fresh('ofp-to-sh3d.mjs', 2)]
  let n = 0
  for (const f of readdirSync(join(FIXTURES, 'sh3d')).filter(n => n.endsWith('.xml'))) {
    const runs = [convert, convert, a.convert, b.convert].map(fn => fn(read(`sh3d/${f}`)))
    for (const r of runs.slice(1)) assertEqual([serialiseOfp(r.ofp), r.entries], [serialiseOfp(runs[0].ofp), runs[0].entries], `${f} -> ofp`)
    n++
  }
  for (const f of readdirSync(join(FIXTURES, 'ofp'))) {
    const doc = JSON.parse(read(`ofp/${f}`))
    const runs = [toSh3d, toSh3d, c.convert, d.convert].map(fn => fn(structuredClone(doc)))
    for (const r of runs.slice(1)) assertEqual([r.xml, r.entries], [runs[0].xml, runs[0].entries], `${f} -> sh3d`)
    n++
  }
  assert(n >= 10, `precondition: only ${n} fixtures`)
})

// Watches what the reader writes to the inflater: the largest write, and
// any write made while the stream had no room (back-pressure not awaited).
// The inflater's own writable takes many chunks before it has no room (Node
// allows 16,384), so a one-chunk writable stands in front of it, as an engine
// that inflates each chunk whole would behave.
async function withWatchedWriter (fn) {
  const Real = globalThis.DecompressionStream
  const seen = { writes: 0, largest: 0, withoutRoom: 0 }
  globalThis.DecompressionStream = class {
    constructor (format) {
      const ds = new Real(format)
      const inner = ds.writable.getWriter()
      const front = new WritableStream({ write: c => inner.write(c), close: () => inner.close(), abort: why => inner.abort(why) }, new CountQueuingStrategy({ highWaterMark: 1 }))
      this.readable = ds.readable
      this.writable = {
        getWriter () {
          const w = front.getWriter()
          return {
            get ready () { return w.ready },
            get closed () { return w.closed },
            get desiredSize () { return w.desiredSize },
            write (chunk) {
              seen.writes++
              seen.largest = Math.max(seen.largest, chunk.length)
              if (w.desiredSize !== null && w.desiredSize <= 0) seen.withoutRoom++
              return w.write(chunk)
            },
            close () { return w.close() },
            abort (why) { return w.abort(why) },
            releaseLock () { w.releaseLock() }
          }
        }
      }
    }
  }
  try { return await fn(seen) } finally { globalThis.DecompressionStream = Real }
}

// Bytes that deflate hardly at all, the same every run.
function noise (n) {
  const out = Buffer.alloc(n)
  let x = 2463534242
  for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0; out[i] = x & 0xff }
  return out
}

test('read .sh3d: the inflater is fed in slices, each written only when it has room', async () => {
  const xml = Buffer.concat([Buffer.from("<?xml version='1.0'?><home><!-- "), Buffer.from(noise(300_000).toString('hex')), Buffer.from(' --></home>')])
  const zip = zipOf([{ name: 'Home.xml', data: xml }])
  await withWatchedWriter(async seen => {
    const r = await readSh3d(zip)
    assertEqual(r.xml.length, xml.length, 'precondition: read whole')
    assert(seen.writes >= 3, `precondition: only ${seen.writes} writes`)
    assert(seen.largest <= INFLATE_SLICE, `a write of ${seen.largest} bytes, over ${INFLATE_SLICE}`)
    assertEqual(seen.withoutRoom, 0, 'writes made while the stream had no room')
  })
  // A bomb, refused at the cap, fed the same way. (Whether feeding stops early
  // depends on the engine: Node takes the input as fast as it is written and
  // inflates lazily, so here only the writes themselves are checked.)
  const bomb = zipOf([{ name: 'Home.xml', data: Buffer.alloc(60_000_000), size: 1000 }])
  await withWatchedWriter(async seen => {
    const e = await refusal(readSh3d(bomb, { maxHomeBytes: 1_000_000 }))
    assert(e instanceof TooLarge, `expected TooLarge, got ${e?.name}`)
    const slices = Math.ceil(listZip(bomb)[0].packedSize / INFLATE_SLICE)
    assert(slices >= 3, `precondition: the bomb is ${slices} slices`)
    assert(seen.largest <= INFLATE_SLICE, `a write of ${seen.largest} bytes, over ${INFLATE_SLICE}`)
    assertEqual(seen.withoutRoom, 0, 'writes made while the stream had no room')
  })
})

test('read .sh3d: whether text is a home is linear, and allows one DOCTYPE', () => {
  assert(isHomeXml("<!DOCTYPE home [<!ELEMENT home ANY>]><home/>"), 'one DOCTYPE with a subset')
  assert(isHomeXml('<!DOCTYPE home>\n<home>[not a subset]</home>'), 'a [ after the DOCTYPE')
  assert(!isHomeXml('<!DOCTYPE home><!DOCTYPE home><home/>'), 'two DOCTYPEs')
  for (const [what, text] of [['DOCTYPEs', '<!DOCTYPE a>'.repeat(200_000)], ['comments', '<!-- c -->'.repeat(200_000)], ['instructions', '<?p x?>'.repeat(200_000)]]) {
    const t0 = performance.now()
    const r = isHomeXml(text + '<home/>')
    const ms = performance.now() - t0
    assert(ms < 1000, `${what}: ${Math.round(ms)} ms for ${text.length} characters`)
    if (what !== 'DOCTYPEs') assert(r, `${what}: not a home`)
  }
})

test('read .sh3d: a zip that is not Sweet Home 3D by its marks is NotSh3d even when encrypted or zip64; one that is, is Damaged', async () => {
  const cases = [
    ['an encrypted OFP package', zipOf([{ name: 'plan.ofp.json', data: '{}', flags: 1 }]), NotSh3d],
    ['a strongly encrypted zip', zipOf([{ name: 'a.txt', data: 'x', flags: 0x41 }]), NotSh3d],
    ['an AES zip', zipOf([{ name: 'a.txt', data: 'x', method: 99 }]), NotSh3d],
    ['a zip64 zip', zipOf([{ name: 'a.txt', data: 'x' }], { zip64: true }), NotSh3d],
    ['an encrypted Home.xml', zipOf([{ name: 'Home.xml', data: HOME_TEXT, flags: 1 }]), Damaged],
    ['strong encryption beside Home.xml', zipOf([{ name: 'Home.xml', data: HOME_TEXT }, { name: '0', data: 'm', flags: 0x40 }]), Damaged],
    ['AES beside Home.xml', zipOf([{ name: 'Home.xml', data: HOME_TEXT }, { name: '0', data: 'm', method: 99 }]), Damaged],
    ['a zip64 Sweet Home 3D file', zipOf([{ name: 'Home.xml', data: HOME_TEXT }], { zip64: true }), Damaged],
    ['an old file in a zip64 zip', zipOf([{ name: 'Home', data: 'serialised' }], { zip64: true }), OldSh3d]
  ]
  for (const [what, bytes, Want] of cases) {
    const e = await refusal(readSh3d(bytes))
    assert(e instanceof Want, `${what}: expected ${Want.name}, got ${e?.name ?? 'no error'}`)
  }
  assertEqual(listZip(zipOf([{ name: 'plan.ofp.json', data: '{}' }], { zip64: true })).map(e => [Buffer.from(e.name).toString(), e.zip64]), [['plan.ofp.json', true]], 'a zip64 directory is listed')
})

test('read .sh3d: a directory that cannot be read is Damaged, never another error', async () => {
  const good = [{ name: 'Home.xml', data: HOME_TEXT }]
  const cases = {
    'a local header past the end of the file': zipOf([{ ...good[0], localAt: 1_000_000 }]),
    'a local header that is not one': zipOf([{ ...good[0], localAt: 5 }]),
    'a name running past the directory': zipOf([{ ...good[0], nameLength: 60_000 }]),
    'Home.xml cut short': zipOf([{ ...good[0], packedSize: 1_000_000 }]),
    'a directory larger than the file': zipOf(good, { end: { cdSize: 1_000_000 } }),
    'zip64 markers with no locator': zipOf(good, { end: { count: 0xffff } }),
    'a second disk': zipOf(good, { end: { disk: 1 } }),
    'a zip64 locator naming a record past the file': zipOf(good, { zip64RecordAt: 2n ** 40n }),
    'a zip64 locator naming a record that overlaps it': zipOf(good, { zip64RecordAt: BigInt(zipOf(good).length - 22 - 40) })
  }
  for (const [what, bytes] of Object.entries(cases)) {
    const e = await refusal(readSh3d(bytes))
    assert(e instanceof Damaged, `${what}: expected Damaged, got ${e?.name ?? 'no error'}: ${e?.message}`)
  }
})

test('read .sh3d: the end record is the one whose comment reaches the end, even when the comment holds a false one', async () => {
  const fake = 'PK\x05\x06' + '\0'.repeat(18)
  const r = await readSh3d(zipOf([{ name: 'Home.xml', data: HOME_TEXT }], { comment: `x${fake}y` }))
  assertEqual(r.xml, HOME_TEXT, 'read through the real end record')
})

test('read .sh3d: an embedded file with the longest name a zip allows is counted, on a small stack', async () => {
  const r = await readSh3d(zipOf([{ name: 'Home.xml', data: HOME_TEXT }, { name: 'm'.repeat(65_535), data: 'x' }]))
  assertEqual(r.embedded, 1, 'embedded')
  // a browser worker's stack is smaller than Node's: run the count on one that size
  const code = `import { embeddedCount } from ${JSON.stringify(new URL('../src/read-sh3d.mjs', import.meta.url).href)}
console.log(embeddedCount([{ name: new Uint8Array(65535).fill(109), dir: false }]))`
  const run = spawnSync(process.execPath, ['--stack-size=200', '--input-type=module', '-e', code], { encoding: 'utf8' })
  assertEqual([run.status, run.stdout.trim()], [0, '1'], `on a small stack: ${run.stderr.split('\n').find(l => /Error/.test(l)) ?? ''}`)
})

test('read .sh3d: duplicate names: the last Home.xml is read and each embedded name counted once, as the command line does', async () => {
  const other = HOME_TEXT.replace("id='w'", "id='w2'")
  const zip = zipOf([{ name: 'Home.xml', data: HOME_TEXT }, { name: '0', data: 'a' }, { name: '0', data: 'b' }, { name: '1', data: 'c' }, { name: 'Home.xml', data: other }])
  const r = await readSh3d(zip)
  assertEqual([r.xml, r.embedded], [other, 2], 'readSh3d')
  const { readHomeXml } = await import('../bin/sh3d-to-ofp.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'read-sh3d-'))
  try {
    writeFileSync(join(dir, 'a.sh3d'), zip)
    const cli = readHomeXml(join(dir, 'a.sh3d'))
    assertEqual([cli.xml, cli.notes], [other, ['2 embedded files (models, textures, icons) not carried']], 'the command line')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('read .sh3d: a byte order mark is kept, as the command line keeps it; a large file that is not a home is NotSh3d', async () => {
  const bom = '\uFEFF' + HOME_TEXT
  const zip = zipOf([{ name: 'Home.xml', data: bom }])
  assertEqual((await readSh3d(zip)).xml, bom, 'in a zip')
  assertEqual((await readSh3d(Buffer.from(bom))).xml, bom, 'bare')
  const { readHomeXml } = await import('../bin/sh3d-to-ofp.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'read-sh3d-'))
  try {
    writeFileSync(join(dir, 'a.sh3d'), zip)
    assertEqual(readHomeXml(join(dir, 'a.sh3d')).xml, bom, 'the command line')
  } finally { rmSync(dir, { recursive: true, force: true }) }
  assert((await refusal(readSh3d(Buffer.from('{"a":1}' + ' '.repeat(2000)), { maxHomeBytes: 100 }))) instanceof NotSh3d, 'JSON over the cap')
  assert((await refusal(readSh3d(Buffer.from(HOME_TEXT + ' '.repeat(2000)), { maxHomeBytes: 100 }))) instanceof TooLarge, 'a home over the cap')
})

// ---- catalogue pieces ----

test('catalogue: every piece names a catalogue id and model path inside the app, and nothing else', () => {
  for (const p of Object.values(PIECES)) {
    assert(/^eTeks#\w+$/.test(p.catalogId), `bad id ${p.catalogId}`)
    for (const k of ['model', 'icon']) assert(p[k].startsWith('com/eteks/sweethome3d/io/resources/') && !p[k].startsWith('/'), `${p.catalogId} ${k} ${p[k]}`)
  }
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
  furnitureGroup: ['name'],
  transformation: ['name', 'matrix'],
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
    const { xml } = toSh3d(JSON.parse(read(`ofp/${name}`)))
    assertEqual(writtenHomeProblems(xml), [], 'problems')
    // no zip to hold models: every piece is a default-catalogue piece, named by id and path
    const known = new Set(Object.values(PIECES).map(p => p.model))
    const all = node => node.children.flatMap(c => [c, ...all(c)])
    for (const pc of all(homeOf(xml)).filter(c => c.name === 'pieceOfFurniture' || c.name === 'doorOrWindow')) {
      assert(pc.attrs.catalogId, `<${pc.name} id='${pc.attrs.id}'> has no catalogId`)
      assert(known.has(pc.attrs.model), `<${pc.name} id='${pc.attrs.id}'> model ${pc.attrs.model} is not a catalogue piece's`)
      const own = Object.values(PIECES).find(p => p.model === pc.attrs.model)
      assertEqual(pc.attrs.catalogId, own.catalogId, `<${pc.name} id='${pc.attrs.id}'> catalogId`)
    }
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
  // the model's top tread is 0.723 of its height: the piece is taller than the rise by its handrail
  assertEqual(stair.attrs.height, '366.5284', 'stair height (cm)')
  assert(Math.abs(366.5284 * STAIRCASE_CLIMB - 265) < 0.01, 'its top tread at the rise of 265 cm')
  assertEqual(stair.attrs.modelMirrored, undefined, 'the handrail stays on the open side (the wall is on the left)')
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
  assert(notes.some(n => /^Room "room-open" is not written: the walls around it do not enclose it\.$/.test(n)), `no note: ${notes.join(' | ')}`)
})

test('room outline: a point inside a wall finds no outline', () => {
  const doc = JSON.parse(read('ofp/01-single-room.json'))
  assertEqual(roomOutline({ id: 'r', point: [2, -0.15] }, doc), { reason: 'the point that marks it is inside a wall' }, 'result')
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

test('ofp -> sh3d: flipSash is an option, and the environment does not set it', () => {
  const doc = JSON.parse(read('ofp/01-single-room.json'))
  const plain = toSh3d(doc).xml
  const flipped = toSh3d(doc, { flipSash: true }).xml
  assert(/<sash /.test(plain), 'precondition: example 01 writes a sash')
  assert(plain !== flipped, 'flipSash changed nothing')
  const saved = process.env.OFP_SH3D_TEST_FLIP_SASH
  process.env.OFP_SH3D_TEST_FLIP_SASH = '1'
  try {
    assertEqual(toSh3d(doc).xml, plain, 'the writer read the environment')
  } finally {
    if (saved === undefined) delete process.env.OFP_SH3D_TEST_FLIP_SASH
    else process.env.OFP_SH3D_TEST_FLIP_SASH = saved
  }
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
    const row = readme.split(/\r?\n/).find(l => l.startsWith('|') && l.includes(`\`demo/${o.sh3d}\``))
    assert(row, `no README row for demo/${o.sh3d}`)
    if (!o.openedInApp) assert(/\| not opened \|$/.test(row), `README row for demo/${o.sh3d} does not say "not opened" for the file as it is now`)
    else assert(!/not opened/.test(row), `README row for demo/${o.sh3d} says "not opened", but the manifest records these bytes as opened`)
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
  assert(notes.some(n => /^Corner left open: .*: a:end b:start$/.test(n)), `no note: ${notes.join(' | ')}`)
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
  assert(notes.some(n => /^Item "rad" hangs on wall "gone", which is missing; it is written where the file last placed it/.test(n)), 'no note')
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

// (an open door's piece is the box round its open leaf: see the test of open doors)
test('openings: every closed door and window frame reaches past its hole, so no frame face lies in a reveal or a wall face', () => {
  for (const name of ofpFixtures()) {
    for (const p of homeOf(toSh3d(JSON.parse(read(`ofp/${name}`))).xml).children.filter(c => c.name === 'doorOrWindow' && !c.children.some(k => k.name === 'transformation'))) {
      const a = Object.fromEntries(Object.entries(p.attrs).map(([k, v]) => [k, +v]))
      assert(a.wallLeft > 0 && a.wallLeft + a.wallWidth < 1, `${name} ${p.attrs.id}: frame does not reach past the jambs`)
      assert(a.wallTop > 0 && a.wallTop + a.wallHeight <= 1, `${name} ${p.attrs.id}: frame does not reach above the head`)
      assert(a.wallDistance > 0 && a.wallDistance + a.wallThickness < 1, `${name} ${p.attrs.id}: frame does not stand proud of both wall faces`)
    }
  }
})

test('worktops: a unit under a worktop stops at its underside', () => {
  const home = homeOf(toSh3d(JSON.parse(read('ofp/02-open-plan-flat.json'))).xml)
  const h = id => home.children.find(c => c.attrs.id === id).attrs.height
  assertEqual([h('cab-1'), h('sink-1'), h('fridge-1'), h('worktop-1')], ['87.0', '111.9346', '180.0', '3.0'], 'heights (the sink\'s rim is at the worktop\'s top, its tap above)')
})

test('worktops: a sink let into a run or an island shows its bowl: whole unit, cabinet and worktop cut round it', () => {
  const doc = { openfloorplan: '0.0.1', metadata: { name: 'Sinks' }, items: [
    { id: 'run', type: 'kitchenCabinet', position: [0, 0], width: 3, depth: 0.6, height: 0.87 },
    { id: 'sink', type: 'kitchenSink', position: [0.5, 0], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7 },
    { id: 'island', type: 'kitchenIsland', position: [0, -3], width: 2, depth: 0.9, height: 0.87, rotation: 90 },
    { id: 'isink', type: 'kitchenSink', position: [0.15, -3], width: 0.6, depth: 0.5, height: 0.2, elevation: 0.7, rotation: 90 }],
  worktops: [{ id: 'top', polygon: { outer: [[-1.5, -0.32], [1.5, -0.32], [1.5, 0.3], [-1.5, 0.3]] } },
    { id: 'itop', polygon: { outer: [[-0.8, -4], [0.45, -4], [0.45, -2], [-0.8, -2]] } }] }
  const { xml, notes } = toSh3d(doc)
  const boxes = homeOf(xml).children.filter(c => c.name === 'pieceOfFurniture').map(c => {
    const a = c.attrs, turned = Math.abs(Math.sin(+(a.angle ?? 0))) > 0.5
    const w = (turned ? +a.depth : +a.width) / 2, d = (turned ? +a.width : +a.depth) / 2
    return { sink: a.catalogId === 'eTeks#sink', rim: a.catalogId === 'eTeks#sink' ? +a.elevation + +a.height * 85 / 105.716 : +a.elevation + +a.height, x: [+a.x - w, +a.x + w], y: [+a.y - d, +a.y + d] }
  })
  const apart = (p, q) => p.x[1] <= q.x[0] + 0.01 || q.x[1] <= p.x[0] + 0.01 || p.y[1] <= q.y[0] + 0.01 || q.y[1] <= p.y[0] + 0.01
  const sinks = boxes.filter(b => b.sink)
  assertEqual(sinks.length, 2, 'sinks')
  for (const s of sinks) {
    assert(Math.abs(s.rim - 90) < 0.01, `rim at ${s.rim}`)
    for (const b of boxes) if (b !== s) assert(apart(s, b), `something stands in the sink at ${s.x} ${s.y}: ${b.x} ${b.y}`)
  }
  // nothing is lost: the cabinets, less the sinks' own ground, still fill their outlines
  const ground = boxes.filter(b => b.rim < 88 || b.sink).reduce((a, b) => a + (b.x[1] - b.x[0]) * (b.y[1] - b.y[0]), 0)
  assert(Math.abs(ground - (300 * 60 + 200 * 90)) < 1, `units cover ${ground} cm2`)
  assert(!notes.some(n => /run-2|island-2/.test(n)), `a note names an added piece: ${notes.join(' | ')}`)
  assertEqual(compare(normalise(doc), normalise(viaSh3d(doc))), [], 'round trip')
})

test('worktops: a sink across two cabinets, in a gap, standing in a run, or with levels named only in part still shows its bowl, at its own size', () => {
  const cab = (id, x, more) => ({ id, type: 'kitchenCabinet', position: [x, 0], width: 1, depth: 0.6, height: 0.87, ...more })
  const sink = (x, more) => ({ id: 'sink', type: 'kitchenSink', position: [x, 0], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7, ...more })
  const cases = {
    across: { items: [cab('a', -0.5), cab('b', 0.5), sink(0.1)] },
    'on the joint': { items: [cab('a', -0.5), cab('b', 0.5), sink(0)] },
    'in a gap': { items: [cab('a', -0.9), cab('b', 0.9), sink(0)] },
    standing: { items: [cab('a', 0, { width: 2 }), sink(0, { elevation: undefined, height: 0.87 })] },
    'levels in part': { levels: [{ id: 'g', elevation: 0 }], items: [cab('a', 0, { width: 2, level: 'g' }), sink(0, { level: 'g' })] }
  }
  for (const [name, part] of Object.entries(cases)) {
    const doc = { openfloorplan: '0.0.1', metadata: { name }, worktops: [{ id: 'top', polygon: { outer: [[-1.4, -0.3], [1.4, -0.3], [1.4, 0.3], [-1.4, 0.3]] } }], ...part }
    const els = homeOf(toSh3d(doc).xml).children.filter(c => c.name === 'pieceOfFurniture').map(c => c.attrs)
    const s = els.find(a => a.catalogId === 'eTeks#sink')
    assertEqual([+s.width, +s.x, +s.elevation], [80, part.items.at(-1).position[0] * 100, 0], `${name}: sink's width, place and base`)
    assert(Math.abs(+s.height * 85 / 105.716 - 90) < 0.01, `${name}: rim at ${+s.height * 85 / 105.716}`)
    for (const a of els) if (a !== s) assert(Math.abs(+a.x - +s.x) >= (+a.width + +s.width) / 2 - 0.1 || Math.abs(+a.y - +s.y) >= (+a.depth + +s.depth) / 2 - 0.1, `${name}: ${a.id} stands in the sink`)
    assertEqual(compare(normalise(doc), normalise(viaSh3d(doc))), [], `${name}: round trip`)
  }
})

test('worktops: what a sink is cut out of keeps its own look, whatever order it is listed in; a worktop no bigger than the sink goes; joints and plinths do not matter', () => {
  const cab = (id, x, more) => ({ id, type: 'kitchenCabinet', position: [x, 0], width: 1, depth: 0.6, height: 0.87, ...more })
  const sink = (x, more) => ({ id: 'sink', type: 'kitchenSink', position: [x, 0], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7, ...more })
  const top = (id, x0, x1) => ({ id, polygon: { outer: [[x0, -0.3], [x1, -0.3], [x1, 0.3], [x0, 0.3]] } })
  const write = (items, worktops) => { const r = toSh3d({ openfloorplan: '0.0.1', metadata: { name: 'S' }, items, worktops }); return { ...r, els: homeOf(r.xml).children.filter(c => c.name === 'pieceOfFurniture').map(c => c.attrs) } }
  const span = a => [(+a.x - a.width / 2).toFixed(1), (+a.x + a.width / 2).toFixed(1)].map(Number)
  const clear = (els, name) => { const s = els.find(a => a.catalogId === 'eTeks#sink'), [p, q] = span(s); for (const a of els) if (a !== s) { const [r, t] = span(a); assert(t <= p + 0.1 || r >= q - 0.1, `${name}: ${a.id} at ${r}..${t} is in the sink at ${p}..${q}`) } }

  const two = write([cab('a', -0.5, { finish: { color: '#ff0000' } }), cab('b', 0.5, { name: 'Blue', finish: { color: '#0000ff' } }), sink(0)], [top('t', -1, 1)])
  clear(two.els, 'two')
  assertEqual(two.els.filter(a => /^[ab]$/.test(a.id)).map(a => [a.id, a.name, a.color, ...span(a)]), [['a', 'kitchenCabinet', 'FFFF0000', -100, -40], ['b', 'Blue', 'FF0000FF', 40, 100]], 'two cabinets, each still itself')

  const tall = cab('tall', -0.7, { width: 0.6, height: 2.2 }), base = cab('base', 0.6, { width: 2 }), shallow = cab('shallow', -0.9, { depth: 0.58 })
  for (const list of [[tall, base], [base, tall]]) { const r = write([...list, sink(0.05)], [top('t', -0.4, 1.6)]); clear(r.els.filter(a => a.id !== 'tall'), `tall unit listed ${list.indexOf(tall)}`); assertEqual(+r.els.find(a => a.id === 'tall').width, 60, 'the tall unit is whole') }
  clear(write([shallow, base, sink(-0.4)], [top('t', -1.4, 1.6)]).els, 'a shallower neighbour')
  clear(write([cab('p', 0, { width: 3, elevation: 0.1, height: 0.77 }), sink(0)], [top('t', -1.5, 1.5)]).els, 'on a plinth')
  clear(write([cab('r', 0, { width: 3 }), sink(0)], [top('t', -1.5, 0), top('u', 0, 1.5)]).els, 'a worktop joint at the sink')

  const own = write([sink(0, { width: 0.6, depth: 0.6 })], [top('t', -0.3, 0.3)])
  assertEqual(own.els.map(a => a.id), ['sink'], 'a worktop the size of its sink')
  assert(own.entries.some(e => e.kind === 'lost' && e.elementId === 't'), 'and that is said')
  const skew = write([sink(0)], [{ id: 't', polygon: { outer: [[-1, -0.3], [1, -0.3], [1, 0.1], [0.8, 0.3], [-1, 0.3]] } }])
  assert(skew.entries.some(e => e.elementId === 'sink' && /bowl is hidden/.test(e.text)), 'a sink left hidden is said')
})

test('worktops: a label on a cabinet cut round a sink stays where it was, even when the sink takes the whole cabinet', () => {
  for (const width of [3, 0.7]) {
    const doc = { openfloorplan: '0.0.1', metadata: { name: 'Label' }, items: [
      { id: 'run', type: 'kitchenCabinet', position: [0, 0], width, depth: 0.6, height: 0.87 },
      { id: 'sink', type: 'kitchenSink', position: [0, 0], width: 0.6, depth: 0.5, height: 0.2, elevation: 0.7 }],
    worktops: [{ id: 'top', polygon: { outer: [[-1.5, -0.3], [1.5, -0.3], [1.5, 0.3], [-1.5, 0.3]] } }],
    labels: [{ id: 'l', text: 'Units', size: 0.1, attachment: { element: 'run' } }] }
    const label = homeOf(toSh3d(doc).xml).children.find(c => c.name === 'label')
    assertEqual(label && +label.attrs.x, 0, `run ${width} m wide`)
  }
})

test('sinks and basins: the rim is at the item\'s height, with the tap above it, and reads back so', () => {
  const doc = { openfloorplan: '0.0.1', metadata: { name: 'Sinks' }, items: [
    { id: 'unit', type: 'kitchenCabinet', position: [0, 0], width: 0.6, depth: 0.6, height: 0.9 },
    { id: 'sink', type: 'kitchenSink', position: [0.6, 0], width: 0.6, depth: 0.6 },
    { id: 'basin', type: 'basin', position: [2, 0], width: 0.55, depth: 0.45, height: 0.85 }] }
  const { xml } = toSh3d(doc)
  const h = id => +homeOf(xml).children.find(c => c.attrs.id === id).attrs.height
  // the catalogue sink is 105.716 cm high with its worktop at 85
  assert(Math.abs(h('sink') * 85 / 105.716 - h('unit')) < 0.01, `sink worktop at ${h('sink') * 85 / 105.716}, counter at ${h('unit')}`)
  const back = Object.fromEntries(toOfp(xml).ofp.items.map(i => [i.id, i.height]))
  assertEqual([back.unit, back.sink, back.basin], [0.9, 0.9, 0.85], 'heights read back')
})

// ---- item types and the catalogue check ----

test('item types: a random catalogue id matches no keyword; a readable one does', () => {
  assertEqual(itemType({ catalogId: 'SpaceMushrooms#tvQ2uS7qW3XDAJgBxQLeR' }), 'other', 'random id')
  assertEqual(itemType({ catalogId: 'eTeks#bedsideTable' }), 'bedsideTable', 'eTeks id')
  assertEqual(itemType({}), 'other', 'no catalogue piece')
})

test('item types: the id decides before the tags, and the order of rules holds', () => {
  assertEqual(itemType({ catalogId: 'eTeks#frame', tags: 'Default, Photo, Picture, Mirror' }), 'picture', 'frame tagged mirror')
  assertEqual(itemType({ catalogId: 'eTeks#cooker', tags: 'Stove, Oven' }), 'rangeCooker', 'cooker tagged oven')
  assertEqual(itemType({ catalogId: 'eTeks#armchair', tags: 'Sofa' }), 'armchair', 'the id before the tags')
  assertEqual(itemType({ catalogId: 'SpaceMushrooms#xyz', tags: 'Default, Bed' }), 'bed', 'tags when the id says nothing')
  // the order of the rules, on tags as the catalogue gives them
  assertEqual(['Gray table lamp', 'Pendant lamp', 'Black Standard Stovetop', 'Bar chair', 'Orange tree', 'Range hood', 'Range cooker'].map(tags => itemType({ tags })),
    ['floorLamp', 'other', 'stovetop', 'barStool', 'tree', 'extractorHood', 'rangeCooker'], 'rules')
})

test('sh3d -> ofp: an item is typed by its catalogue piece, never by the name typed in the file; a room gets no use', () => {
  const xml = "<home><pieceOfFurniture id='a' name='Lit double' catalogId='eTeks#bed140x190' x='0' y='0' width='140' depth='190' height='50'/>" +
    "<pieceOfFurniture id='b' name='Sofa' catalogId='eTeks#armchair' x='300' y='0' width='80' depth='80' height='80'/>" +
    "<pieceOfFurniture id='c' name='Sofa' catalogId='SpaceMushrooms#tvQ2uS7qW3XDAJgBxQLeR' x='500' y='0' width='200' depth='90' height='80'/>" +
    "<pieceOfFurniture id='d' name='Balustrade' catalogId='eTeks#texturableBox' x='0' y='300' width='200' depth='5' height='90'/>" +
    "<pieceOfFurniture id='e' name='Garde-corps' catalogId='eTeks#railing' x='0' y='400' width='200' depth='5' height='90'/>" +
    "<room id='r' name='Kitchen'><point x='0' y='0'/><point x='400' y='0'/><point x='400' y='300'/><point x='0' y='300'/></room></home>"
  const { ofp } = toOfp(xml)
  assertEqual(ofp.items.map(i => [i.id, i.name, i.type]), [['a', 'Lit double', 'doubleBed'], ['b', 'Sofa', 'armchair'], ['c', 'Sofa', 'other'], ['d', 'Balustrade', 'other']], 'items')
  assertEqual(ofp.walls.map(w => [w.id, w.name, w.construction]), [['e', 'Garde-corps', 'open']], 'a railing by its catalogue piece')
  assertEqual([ofp.rooms[0].name, 'use' in ofp.rooms[0]], ['Kitchen', false], 'room')
})

test('catalogue check: reads .properties escapes, and skips, never passes, with no catalogue', () => {
  const pieces = parseCatalogue('id#1=eTeks#a\nname#1=Caf\\u00e9 chair\nid#2=eTeks#b\nwidth#3=1\n')
  assertEqual(pieces.map(p => p.id), ['eTeks#a', 'eTeks#b'], 'ids')
  assertEqual(pieces[0].name, 'Caf\u00e9 chair', 'escape')
  const clean = { ...process.env }; delete clean.SH3D_CATALOGUE
  assertEqual(spawnSync(process.execPath, [join(ROOT, 'scripts/catalogue-check.mjs')], { env: clean }).status, 3, 'unset')
  assertEqual(spawnSync(process.execPath, [join(ROOT, 'scripts/catalogue-check.mjs')], { env: { ...clean, SH3D_CATALOGUE: join(ROOT, 'no-such.jar') } }).status, 2, 'missing')
})

test('items: a door read with no wall, and a model that is not a catalogue model, go back as the piece for their type', () => {
  const doc = { openfloorplan: '0.0.1', items: [
    { id: 'd', type: 'other', width: 0.9, depth: 0.1, position: [0, 0], vendor: 'sweethome3d', catalogId: 'eTeks#door', extensions: { sweethome3d: { model: 'com/eteks/sweethome3d/io/resources/door.obj', doorOrWindow: true } } },
    { id: 's', type: 'sofa', width: 2, depth: 0.9, position: [3, 0], vendor: 'sweethome3d', catalogId: 'eTeks#sofa', extensions: { sweethome3d: { model: 'com/eteks/sweethome3d/io/resources/' } } },
    { id: 'a', type: 'armchair', width: 1, depth: 1, position: [6, 0], vendor: 'sweethome3d', catalogId: 'eTeks#armchair', extensions: { sweethome3d: { model: 'com/eteks/sweethome3d/io/resources/armchair.obj' } } }
  ] }
  const pieces = homeOf(toSh3d(doc).xml).children.filter(c => c.name === 'pieceOfFurniture')
  const by = id => pieces.find(p => p.attrs.id === id).attrs
  assertEqual([by('d').catalogId, by('s').catalogId, by('a').catalogId], ['eTeks#texturableBox', 'eTeks#sofa', 'eTeks#armchair'], 'catalogIds')
  assertEqual(by('s').model, PIECES['eTeks#sofa'].model, 'sofa model')
})

test('commands: both converters run from the command line and exit 0', () => {
  const dir = join(ROOT, 'local', 'cli-test')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  try {
    const out = join(dir, 'a.sh3d')
    const w = spawnSync(process.execPath, [join(ROOT, 'bin/ofp-to-sh3d.mjs'), join(FIXTURES, 'ofp/02-open-plan-flat.json'), '-o', out], { encoding: 'utf8' })
    assertEqual(w.status, 0, `ofp-to-sh3d: ${w.stderr}`)
    assert(!isZip(readFileSync(out)) && readFileSync(out, 'utf8').startsWith('<?xml'), 'the .sh3d is not a bare Home.xml')
    const r = spawnSync(process.execPath, [join(ROOT, 'bin/sh3d-to-ofp.mjs'), out, '-o', join(dir, 'a.ofp.json')], { encoding: 'utf8' })
    assertEqual(r.status, 0, `sh3d-to-ofp: ${r.stderr}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('walls: an open wall is the catalogue\'s railing along it, and reads back as an open wall', () => {
  const doc = JSON.parse(read('ofp/03-two-level-house.json'))
  const { xml } = toSh3d(doc)
  const home = homeOf(xml)
  assert(!home.children.some(c => c.name === 'wall' && c.attrs.id === 'f-balustrade'), 'the balustrade is still a wall')
  // 2.45 m: three railings of 81.67 cm, grouped under the wall's id
  const g = home.children.find(c => c.name === 'furnitureGroup' && c.attrs.id === 'f-balustrade')
  assert(g, 'no railing group')
  assertEqual(g.children.map(r => [r.attrs.catalogId, r.attrs.x, r.attrs.y, r.attrs.width, r.attrs.depth, r.attrs.height, r.attrs.elevation]), [
    ['eTeks#railing', '92.5', '-140.8333', '81.6667', '5.0', '90.0', '0.0'],
    ['eTeks#railing', '92.5', '-222.5', '81.6667', '5.0', '90.0', '0.0'],
    ['eTeks#railing', '92.5', '-304.1667', '81.6667', '5.0', '90.0', '0.0']], 'railings')
  const short = home.children.find(c => c.name === 'pieceOfFurniture' && c.attrs.id === 'f-balustrade-end')
  assertEqual(short && short.attrs.width, '92.5', 'a railing near the catalogue\'s own length is one piece')
  for (const c of home.children.filter(c => c.name === 'wall')) for (const k of ['wallAtStart', 'wallAtEnd']) assert(c.attrs[k] !== 'f-balustrade', `${c.attrs.id} joins the railing`)
  const back = toOfp(xml).ofp.walls.find(w => w.id === 'f-balustrade')
  assert(back && back.construction === 'open', 'not read back as an open wall')
  const orig = doc.walls.find(w => w.id === 'f-balustrade')
  for (const k of ['start', 'end']) for (let i = 0; i < 2; i++) assert(Math.abs(back[k][i] - orig[k][i]) < 0.001, `${k} moved: ${back[k]} vs ${orig[k]}`)
  assertEqual([back.leftWidth, back.rightWidth, back.height], [0.025, 0.025, 0.9], 'size')
})

// ---- the problems seen when examples 05-08 were opened in Sweet Home 3D ----

const example = n => JSON.parse(read(`ofp/${n}.json`))
const descendants = node => node.children.flatMap(c => [c, ...descendants(c)])
const byId = (xml, id) => descendants(homeOf(xml)).find(c => c.attrs.id === id)
const near = (p, q, what, tol = 0.001) => assert(Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol, `${what}: ${p} vs ${q}`)

test('report: every message the writer gives is a sentence, with no OFP field names or British spellings', () => {
  const docs = [...ofpFixtures().map(n => JSON.parse(read(`ofp/${n}`))), COUNTED, structuredClone(UNPLACEABLE)]
  let n = 0
  for (const doc of docs) {
    for (const e of toSh3d(doc).entries) {
      // ids are quoted, or come in a suffix in brackets
      const text = e.text.replace(/"[^"]*"/g, '"…"').replace(/ \((under|[a-z0-9-]+:(start|end)) [^)]*\)$/, '')
      assert(!/\b[a-z]+[A-Z]\w*/.test(text), `a field name: ${e.text}`)
      assert(!/[a-z]\.[a-z]/i.test(text), `a dotted field name: ${e.text}`)
      assert(!/centre|colour|metre|grey/i.test(text), `British spelling: ${e.text}`)
      assert(/^[A-Z0-9]/.test(text), `not a sentence: ${e.text}`)
      n++
    }
  }
  assert(n > 100, `precondition: only ${n} entries`)
})

test('levels: the mezzanine\'s rooms are written, bounded by the double-height walls of the level below', () => {
  const doc = example('08-loft-apartment')
  const { xml, notes } = toSh3d(doc)
  for (const id of ['bedroom', 'bathroom']) {
    const r = byId(xml, id)
    assert(r && r.name === 'room' && r.attrs.level === 'mezzanine', `room ${id} not written on the mezzanine: ${notes.join(' | ')}`)
    assert(r.attrs.floorVisible !== 'false', `room ${id} has no floor`)
  }
  assertEqual(byId(xml, 'mezzanine').attrs.elevation, '270.0', 'the mezzanine floor\'s height')
  within1pct(Math.abs(ringArea(roomOutline(doc.rooms.find(r => r.id === 'bathroom'), doc).ring)), 3.6 * 1.8, 'bathroom')
  // walls that stop below the mezzanine's cut plane do not bound it
  const low = structuredClone(doc)
  for (const w of low.walls) if (w.level === 'main') w.height = 2.5
  assertEqual(roomOutline(low.rooms.find(r => r.id === 'bedroom'), low), { reason: 'the walls around it do not enclose it' }, 'with walls that stop short')
})

test('stairs: the handrail goes on the side away from the wall, and the cut-out turns with it', () => {
  const doc = example('08-loft-apartment')
  const { xml } = toSh3d(doc)
  const st = byId(xml, 'stairs')
  assertEqual([st.attrs.catalogId, st.attrs.modelMirrored], ['eTeks#staircase', 'true'], 'the wall is on the stair\'s right, so the model is mirrored')
  const hole = toOfp(xml).ofp.floorOpenings
  assertEqual(hole.length, 1, 'one floor opening read back')
  const want = doc.floorOpenings[0].polygon.outer
  assertEqual(hole[0].polygon.outer.length, want.length, 'its corners')
  for (const p of want) assert(hole[0].polygon.outer.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.001), `corner ${p} not read back`)
  // with the wall on the other side, the handrail stays on the model's right
  const moved = structuredClone(doc)
  moved.stairs[0].start = [6.05, 7.75]
  assertEqual(byId(toSh3d(moved).xml, 'stairs').attrs.modelMirrored, undefined, 'wall on the left')
})

test('stairs: a stair with landings is a group: a staircase per flight and a box per landing, at their heights', () => {
  const doc = example('06-modern-open-plan-house')
  const { xml } = toSh3d(doc)
  const g = byId(xml, 'stairs')
  assertEqual(g.name, 'furnitureGroup', 'a group')
  const rise = 2.9, per = rise / 16
  assertEqual(g.children.map(c => c.attrs.catalogId), ['eTeks#staircase', 'eTeks#texturableBox', 'eTeks#staircase', 'eTeks#texturableBox', 'eTeks#staircase'], 'pieces')
  const cmOf = v => Number(v) / 100
  const [f1, l1, f2, l2, f3] = g.children.map(c => c.attrs)
  for (const [f, before, risers, what] of [[f1, 0, 3, 'first flight'], [f2, 3, 9, 'second flight'], [f3, 12, 4, 'third flight']]) {
    assert(Math.abs(cmOf(f.elevation) - before * per) < 1e-4, `${what} starts at ${f.elevation} cm`)
    assert(Math.abs(cmOf(f.height) * STAIRCASE_CLIMB - risers * per) < 1e-4, `${what}'s top tread at ${cmOf(f.height) * STAIRCASE_CLIMB} m, not ${risers * per}`)
  }
  for (const [l, top, what] of [[l1, 3 * per, 'first landing'], [l2, 12 * per, 'second landing']]) assert(Math.abs(cmOf(l.elevation) + cmOf(l.height) - top) < 1e-4, `${what}'s top`)
  assert(f3.staircaseCutOutShape && !f1.staircaseCutOutShape && !f2.staircaseCutOutShape, 'only the top flight cuts the floor')
  // read back: one stair item over the whole, cutting the stairwell exactly
  const back = toOfp(xml).ofp
  assertEqual(back.items.filter(i => i.id.startsWith('stairs')).map(i => i.id), ['stairs'], 'one item read back')
  const want = doc.floorOpenings[0].polygon.outer, got = back.floorOpenings[0].polygon.outer
  assertEqual(got.length, want.length, 'stairwell corners')
  for (const p of want) assert(got.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.001), `stairwell corner ${p} not read back`)
  assertEqual(compare(normalise(doc), normalise(back)).filter(d => /stairs|floorOpenings/.test(d)), [], 'stair and stairwell compare equal')
})

test('openings: a double door is the catalogue\'s double French window with two leaves, and reads back as one', () => {
  const doc = example('05-victorian-semi')
  const { xml, notes } = toSh3d(doc)
  const d = byId(xml, 'garden-doors')
  assertEqual([d.attrs.catalogId, d.children.filter(c => c.name === 'sash').length], ['eTeks#doubleFrenchWindow126x200', 2], 'piece and leaves')
  const op = toOfp(xml).ofp.openings.find(o => o.id === 'garden-doors')
  assertEqual([op.kind, op.operation, op.leaves, op.glazed], ['door', 'swing', 2, true], 'read back')
  assert(!notes.some(n => /garden-doors/.test(n)), `a note about the garden doors: ${notes.join(' | ')}`)
})

test('openings: a solid double door is two of the catalogue\'s doors, hinged at the outer jambs, and reads back as one', () => {
  const solid = toSh3d(example('07-city-apartment'))
  const g = byId(solid.xml, 'utility-doors')
  assertEqual(g.name, 'furnitureGroup', 'a group under the opening\'s id')
  assertEqual(g.children.map(c => [c.name, c.attrs.catalogId, c.attrs.width, c.attrs.modelMirrored ?? null, c.children.filter(k => k.name === 'sash').length]),
    [['doorOrWindow', 'eTeks#door', '40.6234', null, 1], ['doorOrWindow', 'eTeks#door', '40.6234', 'true', 1]], 'two one-leaf doors, open, the second mirrored')
  // their holes meet: 32 cm leaves either side of the opening's centre
  const holeCentre = c => Number(c.attrs.x) + (c.attrs.modelMirrored === 'true' ? -1 : 1) * (Number(c.attrs.wallLeft) + Number(c.attrs.wallWidth) / 2 - 0.5) * Number(c.attrs.width)
  const [a, b] = g.children.map(holeCentre)
  assert(Math.abs(b - a - 32) < 1e-4, `the holes' centres are ${b - a} cm apart`)
  assert(!solid.notes.some(n => /utility-doors/.test(n)), `a note about the utility doors: ${solid.notes.join(' | ')}`)
  // every hinge and swing reads back, as the comparison sees them
  const doc = twoLevels()
  doc.walls = [{ id: 'w', level: 'g', start: [0, 0], end: [8, 0], leftWidth: 0.1, rightWidth: 0.1 }]
  doc.openings = [['start', 'left'], ['start', 'right'], ['end', 'left'], ['end', 'right']].map(([hingeEnd, swingSide], i) =>
    ({ id: `d${i}`, wall: 'w', kind: 'door', position: 1 + i * 2, width: 1.4, leaves: 2, hingeEnd, swingSide }))
  const back = viaSh3d(doc)
  assertEqual(back.openings.map(o => [o.id, o.leaves, o.hingeEnd, o.swingSide, o.glazed ?? false]), doc.openings.map(o => [o.id, 2, o.hingeEnd, o.swingSide, false]), 'read back')
  assertEqual(compare(normalise(doc), normalise(back)).filter(d => d.startsWith('openings')), [], 'opening differences')
})

test('openings: a glazed door is the French window, or for a sliding door the slider window; a solid one stays a door', () => {
  const { xml } = toSh3d(example('06-modern-open-plan-house'))
  for (const id of ['living-doors', 'dining-doors', 'master-balcony-doors']) assertEqual(byId(xml, id).attrs.catalogId, 'eTeks#sliderWindow126x200', id)
  const back = toOfp(xml).ofp.openings.find(o => o.id === 'living-doors')
  assertEqual([back.kind, back.operation, back.glazed], ['door', 'sliding', true], 'a glazed sliding door reads back')
  const doc = twoLevels()
  doc.walls = [{ id: 'w', level: 'g', start: [0, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1 }]
  doc.openings = [
    { id: 'glass', wall: 'w', kind: 'door', position: 1, width: 0.9, glazed: true },
    { id: 'solid', wall: 'w', kind: 'door', position: 2.5, width: 0.9 },
    { id: 'slide', wall: 'w', kind: 'door', position: 4.5, width: 1.6, operation: 'sliding' }
  ]
  const x = toSh3d(doc).xml
  assertEqual(['glass', 'solid', 'slide'].map(id => byId(x, id).attrs.catalogId), ['eTeks#frenchWindow85x200', 'eTeks#door', 'eTeks#door'], 'pieces')
  assertEqual(toOfp(x).ofp.openings.map(o => [o.id, o.kind, o.glazed ?? false]), [['glass', 'door', true], ['solid', 'door', false], ['slide', 'door', false]], 'read back')
})

test('walls: a long balustrade is a row of railings near their own length, and reads back as one open wall', () => {
  const doc = example('06-modern-open-plan-house')
  const { xml } = toSh3d(doc)
  const g = byId(xml, 'rail-rear')
  assertEqual(g.name, 'furnitureGroup', 'a group')
  assertEqual(g.children.length, 15, '14.5 m in railings of about 94 cm')
  for (const r of g.children) assertEqual([r.attrs.catalogId, r.attrs.width], ['eTeks#railing', '96.6667'], 'each railing')
  const back = toOfp(xml).ofp.walls.find(w => w.id === 'rail-rear')
  assert(back && back.construction === 'open', 'not read back as one open wall')
  const orig = doc.walls.find(w => w.id === 'rail-rear')
  near(back.start, orig.start, 'start')
  near(back.end, orig.end, 'end')
  // a group of railings that do not run end to end is read as its pieces
  const gap = "<home><furnitureGroup id='g' name='Fence'><pieceOfFurniture id='a' name='Railing' catalogId='eTeks#railing' x='50' y='0' width='100' depth='5' height='90'/><pieceOfFurniture id='b' name='Railing' catalogId='eTeks#railing' x='300' y='0' width='100' depth='5' height='90'/></furnitureGroup></home>"
  assertEqual(toOfp(gap).ofp.walls.map(w => w.id), ['a', 'b'], 'railings with a gap')
})

// Sweet Home 3D turns each leaf by its transformation in the model's own
// coordinates, then stretches the model's box to the piece. Done here the same
// way, every open door must keep the closed door's stretch (so the leaf turns
// rigidly) and have its leaf at its openAngle.
test('openings: a swinging door is written open by its openAngle, its leaf turned on its hinges as Sweet Home 3D turns it', () => {
  let n = 0
  for (const name of ['07-city-apartment', '05-victorian-semi', '01-single-room']) {
    const doc = example(name)
    for (const p of descendants(homeOf(toSh3d(doc).xml)).filter(c => c.name === 'doorOrWindow' && HINGED[c.attrs.catalogId])) {
      const a = Object.fromEntries(Object.entries(p.attrs).map(([k, v]) => [k, Number(v)]))
      const model = HINGED[p.attrs.catalogId]
      const moves = p.children.filter(c => c.name === 'transformation')
      const opId = p.attrs.id.replace(/-leaf-\d$/, '')
      const op = doc.openings.find(o => o.id === opId)
      const openAngle = op.openAngle ?? 90
      if (openAngle === 0) { assertEqual(moves.length, 0, `${p.attrs.id}: closed, but turned`); continue }
      assertEqual(moves.map(m => m.attrs.name), model.leaves.map(l => l.hinge), `${p.attrs.id}: one turn per hinge`)
      const W = a.width / 100, D = a.depth / 100
      const holeW = a.wallWidth * W, t = a.wallThickness * D
      const leafPts = model.leaves.flatMap(l => l.outline)
      const mw = Math.max(model.frame[0][1], ...leafPts.map(q => q[0])) - Math.min(model.frame[0][0], ...leafPts.map(q => q[0]))
      const md = Math.max(model.frame[1][1], ...leafPts.map(q => q[1])) - Math.min(model.frame[1][0], ...leafPts.map(q => q[1]))
      const dx = (holeW + 2 * FRAME) / mw, dz = (t + 2 * FRAME) / md
      // the model with its leaves turned, and the stretch that fits it to the piece
      const pts = [[model.frame[0][0], model.frame[1][0]], [model.frame[0][1], model.frame[1][1]]]
      const turned = []
      model.leaves.forEach((l, k) => {
        const m = moves[k].attrs.matrix.split(' ').map(Number)
        const apply = ([x, z]) => [m[0] * x + m[2] * z + m[3], m[8] * x + m[10] * z + m[11]]
        pts.push(...l.outline.map(apply))
        turned.push({ l, apply })
      })
      const sx = W / (Math.max(...pts.map(q => q[0])) - Math.min(...pts.map(q => q[0])))
      const sz = D / (Math.max(...pts.map(q => q[1])) - Math.min(...pts.map(q => q[1])))
      assert(Math.abs(sx - dx) < 1e-5 * dx && Math.abs(sz - dz) < 1e-5 * dz, `${p.attrs.id}: stretched ${sx}, ${sz}, not the closed door's ${dx}, ${dz}`)
      for (const { l, apply } of turned) {
        const h = l.pivot, q = apply([h[0] + (l.side === 'left' ? 0.5 : -0.5), h[1]]), hh = apply(h)
        const turn = Math.atan2(sz * (q[1] - hh[1]), sx * (q[0] - hh[0]) * (l.side === 'left' ? 1 : -1)) * 180 / Math.PI
        assert(Math.abs(Math.abs(turn) - openAngle) < 1e-4, `${p.attrs.id} ${l.hinge}: turned ${turn}°, not ${openAngle}°`)
      }
      n++
    }
  }
  assert(n >= 10, `precondition: only ${n} open doors checked`)
  // closed: no turn, and the piece is the closed door
  const doc = example('01-single-room')
  doc.openings.find(o => o.id === 'door-1').openAngle = 0
  const d = byId(toSh3d(doc).xml, 'door-1')
  assertEqual([d.children.filter(c => c.name === 'transformation').length, d.attrs.width], [0, '92.0'], 'a closed door')
  // and the angle reads back
  doc.openings.find(o => o.id === 'door-1').openAngle = 60
  assertEqual(viaSh3d(doc).openings.find(o => o.id === 'door-1').openAngle, 60, 'openAngle read back')
})

test('items: an appliance standing in a cabinet is a little narrower and a little forward of it, and says so', () => {
  const doc = example('07-city-apartment')
  const { xml, notes } = toSh3d(doc)
  const oven = byId(xml, 'oven').attrs, unit = byId(xml, 'oven-unit').attrs
  assertEqual([unit.x, unit.y, unit.width, unit.depth], ['720.0', '-30.0', '60.0', '60.0'], 'the cabinet as it is')
  // the oven faces up the page (rotation 180), into the kitchen: forward is +y in OFP, -y in Sweet Home 3D
  // the catalogue oven's face lies 0.038 / 0.4775 of its depth behind its box's front, so its box
  // comes forward by that (4.77 cm at 60 cm deep) plus 5 mm, putting its face 5 mm in front of the unit
  assertEqual([oven.x, oven.y, oven.width, oven.depth], ['720.0', '-35.2749', '58.0', '60.0'], 'the oven: 2 cm narrower, its face 5 mm forward, as deep')
  // the dishwasher's model has no inset recorded: its box comes forward 5 mm
  assertEqual(byId(xml, 'dishwasher').attrs.y, '-30.5', 'the dishwasher: 5 mm forward')
  assert(notes.some(n => /^The appliance stands in a cabinet, .*: oven \(in oven-unit\), dishwasher \(in units\)$/.test(n)), `no note: ${notes.join(' | ')}`)
  // the fridge stands beside the cabinets, not in one
  assertEqual(byId(xml, 'fridge').attrs.width, '60.0', 'the fridge')
  // the trip back excuses the change, and only that
  const back = viaSh3d(doc)
  assertEqual(compare(normalise(doc), normalise(back)).filter(d => /oven|dishwasher/.test(d)), [], 'compared')
  const moved = structuredClone(back)
  moved.items.find(i => i.id === 'oven').height = 0.7
  assert(compare(normalise(doc), normalise(moved)).some(d => /items oven\.height/.test(d)), 'a real change to the oven is still seen')
})

test('walls: a glass balustrade says it is drawn as a railing with balusters; other walls keep the general line', () => {
  const { notes } = toSh3d(example('06-modern-open-plan-house'))
  assert(notes.includes('A glass balustrade is drawn as the catalogue\'s railing with balusters, which has no glass panel: rail-1, rail-2, rail-3, rail-left, rail-rear, rail-right'), `no note: ${notes.join(' | ')}`)
  const general = notes.find(n => n.startsWith('The wall\'s material is not kept; only its color is written: '))
  assert(general && !/rail-/.test(general) && /g-left/.test(general), `the general line: ${general}`)
})

test('walls: a face with no finish takes the color of what the wall is made of; the report says only what is lost', () => {
  const wall = (id, y, more) => ({ id, start: [0, y], end: [4, y], leftWidth: 0.1, rightWidth: 0.1, height: 2.4, ...more })
  const brick = { material: 'brick', color: '#a4553a' }
  const doc = { openfloorplan: '0.0.1', walls: [
    wall('whole', 0, { material: brick }),
    wall('one', 1, { material: brick, leftFinish: { color: '#ffffff' } }),
    wall('tiled', 2, { material: brick, leftFinish: { material: 'tile' } }),
    wall('both', 3, { material: brick, leftFinish: { color: '#ffffff' }, rightFinish: { color: '#eeeeee' } }),
    wall('plain', 4, { material: { material: 'concrete' } }),
    wall('painted', 5, { material: { color: '#a4553a' } }),
    wall('rail', 6, { construction: 'open', material: { material: 'metal', color: '#2f3336' } })
  ] }
  const { xml, notes } = toSh3d(doc)
  const sides = id => { const a = byId(xml, id).attrs; return [a.leftSideColor, a.rightSideColor] }
  assertEqual(['whole', 'one', 'tiled', 'both', 'plain', 'painted'].map(sides), [
    ['FFA4553A', 'FFA4553A'], ['FFFFFFFF', 'FFA4553A'], [undefined, 'FFA4553A'], ['FFFFFFFF', 'FFEEEEEE'], [undefined, undefined], ['FFA4553A', 'FFA4553A']
  ], 'side colors')
  for (const line of [
    'The wall\'s material is not kept; only its color is written: whole, one, tiled',
    'The wall\'s own material and color are not kept, as each of its faces has a finish of its own: both',
    'The wall\'s material is not kept: plain',
    'The balustrade\'s material and color are not kept: it is the catalogue\'s railing: rail'
  ]) assert(notes.includes(line), `no "${line}" in: ${notes.join(' | ')}`)
  assert(!notes.some(n => /painted/.test(n)), 'a wall with only a color loses nothing')
  const back = viaSh3d(doc).walls.find(w => w.id === 'whole')
  assertEqual([back.leftFinish, back.rightFinish], [{ color: '#a4553a' }, { color: '#a4553a' }], 'back: the faces\' finishes')
})

test('sh3d -> ofp: door, window or doorway, and how it opens, come from the catalogue piece and whether the hole starts at the floor, never the name', () => {
  // our own glazed sliding door, its name taken out: still a sliding door
  const xml = toSh3d(example('06-modern-open-plan-house')).xml.replace(/ name='Sliding door'/g, " name='x'")
  const living = toOfp(xml).ofp.openings.find(o => o.id === 'living-doors')
  assertEqual([living.kind, living.operation, living.glazed], ['door', 'sliding', true], 'the glazed sliding door')
  const wall = "<wall id='w' xStart='0' yStart='0' xEnd='2000' yEnd='0' height='250' thickness='20'/>"
  const dw = (id, name, catalogId, x, elevation, height = 200) => `<doorOrWindow id='${id}' name='${name}' ${catalogId ? `catalogId='${catalogId}' ` : ''}x='${x}' y='0' elevation='${elevation}' width='90' depth='20' height='${height}'/>`
  const home = `<home>${[
    dw('slider-floor', 'Window', 'eTeks#sliderWindow126x200', 100, 0),
    dw('slider-sill', 'Door', 'eTeks#sliderWindow126x200', 300, 90, 120),
    dw('hung', 'Sliding door', 'eTeks#doubleHungWindow80x122', 500, 90, 120),
    dw('garage', 'Window', 'eTeks#garageDoor', 700, 0),
    dw('frame', 'Window', 'eTeks#doorFrame', 900, 0),
    dw('fixed-sill', 'Door', 'eTeks#fixedWindow85x123', 1100, 90, 120),
    dw('own-floor', 'Window', 'SpaceMushrooms#tvQ2uS7qW3XDAJgBxQLeR', 1300, 1),
    dw('own-sill', 'Door', undefined, 1500, 60, 120)
  ].join('')}${wall}</home>`
  const got = Object.fromEntries(toOfp(home).ofp.openings.map(o => [o.id, [o.kind, o.operation ?? null]]))
  assertEqual(got, {
    'slider-floor': ['door', 'sliding'], 'slider-sill': ['window', 'sliding'], hung: ['window', 'verticalSliding'], garage: ['door', 'verticalSliding'],
    frame: ['doorway', null], 'fixed-sill': ['window', null], 'own-floor': ['door', null], 'own-sill': ['window', null]
  }, 'kind and operation')
  // a solid sliding door is the catalogue's door, and comes back swinging, as its report says
  const { notes } = toSh3d(example('anchor-end'))
  assert(notes.some(n => /^The solid sliding door is shown as the catalogue's door.*: door-slide$/.test(n)), `no note: ${notes.join(' | ')}`)
})

test('openings: a window-only piece is a window and a door-only piece a door whatever the height; the dual-use ones go by the floor, and the writer says where they flip', () => {
  const walls = [[0, 0, 5, 0], [5, 0, 5, 4], [5, 4, 0, 4], [0, 4, 0, 0]].map(([a, b, c, d], i) => ({ id: `w${i + 1}`, start: [a, b], end: [c, d], leftWidth: 0.1, rightWidth: 0.1, height: 2.5 }))
  const doc = { openfloorplan: '0.0.1', walls, openings: [
    { id: 'win0', wall: 'w1', kind: 'window', position: 1, width: 1.2, height: 2.2, sillHeight: 0 },
    { id: 'win1', wall: 'w1', kind: 'window', position: 3, width: 1.2, height: 2.2, sillHeight: 0.01, operation: 'sideHung' },
    { id: 'd2', wall: 'w2', kind: 'door', position: 1.5, width: 1.6, height: 2.1, leaves: 2, hingeEnd: 'end', swingSide: 'right' },
    { id: 'd1', wall: 'w3', kind: 'door', position: 2, width: 0.9, height: 2.1, hingeEnd: 'end', swingSide: 'right', openAngle: 60 },
    { id: 'step', wall: 'w3', kind: 'door', position: 4, width: 0.8, height: 2, sillHeight: 0.15 },
    { id: 'gd', wall: 'w4', kind: 'door', position: 2, width: 0.9, height: 2.1, sillHeight: 0.3, glazed: true },
    { id: 'slide-floor', wall: 'w4', kind: 'window', position: 3.4, width: 1.2, height: 2, sillHeight: 0, operation: 'sliding' }
  ] }
  const { xml, notes } = toSh3d(doc)
  const back = Object.fromEntries(toOfp(xml).ofp.openings.map(o => [o.id, [o.kind, o.operation ?? null, o.leaves ?? 1, o.hingeEnd ?? null, o.swingSide ?? null, o.openAngle ?? 90, o.glazed ?? false]]))
  assertEqual(back, {
    win0: ['window', null, 1, null, null, 90, false], win1: ['window', 'sideHung', 1, 'start', 'left', 90, false],
    d2: ['door', 'swing', 2, 'end', 'right', 90, false], d1: ['door', 'swing', 1, 'end', 'right', 60, false], step: ['door', 'swing', 1, 'start', 'left', 90, false],
    // the two that flip, as the report says
    gd: ['window', 'sideHung', 1, 'start', 'left', 90, false], 'slide-floor': ['door', 'sliding', 1, null, null, 90, true]
  }, 'read back')
  assert(notes.some(n => /^The door does not start at the floor and is drawn as a catalogue French or slider window.*: gd$/.test(n)), `no note for gd: ${notes.join(' | ')}`)
  assert(notes.some(n => /^The window starts at the floor and is drawn as the catalogue's slider window.*: slide-floor$/.test(n)), `no note for slide-floor: ${notes.join(' | ')}`)
  assert(!notes.some(n => /win0|win1|step/.test(n) && /read back into OFP it is a/.test(n)), `a flip noted that does not happen: ${notes.join(' | ')}`)
  // a solid door of three leaves is drawn as the double French window: the report says door, not glazed door
  const three = toSh3d({ ...doc, openings: [{ id: 'd3', wall: 'w1', kind: 'door', position: 2.5, width: 2.1, height: 2.1, leaves: 3, sillHeight: 0.3 }] })
  assert(three.notes.some(n => /^The door does not start at the floor .*: d3$/.test(n)), `no note for d3: ${three.notes.join(' | ')}`)
  // the writer and the reader put a hole 2 cm up on the same side of the floor test
  for (const [sill, kind] of [[0.02, 'door'], [0.0201, 'window']]) {
    const r = toSh3d({ ...doc, openings: [{ id: 'sw', wall: 'w1', kind: 'window', position: 2.5, width: 1.2, height: 2, sillHeight: sill, operation: 'sliding' }] })
    assertEqual(toOfp(r.xml).ofp.openings[0].kind, kind, `a sliding window ${sill} m up`)
    assertEqual(r.notes.some(n => /: sw$/.test(n) && /read back into OFP it is a sliding door/.test(n)), kind === 'door', `the report for ${sill} m`)
  }
  // a double door read back takes its group's name
  const pair = toOfp(toSh3d(example('07-city-apartment')).xml).ofp.openings.find(o => o.id === 'utility-doors')
  assertEqual(pair.extensions.sweethome3d.name, 'Double door', 'the group\'s name')
})

test('items: a rug with no color of its own is shown in a color, and says so; a rug with one keeps it', () => {
  const doc = example('07-city-apartment')
  delete doc.items.find(i => i.id === 'rug').finish
  const { xml, notes } = toSh3d(doc)
  assertEqual(byId(xml, 'rug').attrs.color, 'FF8C4A3C', 'the shown color')
  assert(notes.some(n => /^The rug has no color of its own.*: rug$/.test(n)), `no note: ${notes.join(' | ')}`)
  doc.items.find(i => i.id === 'rug').finish = { color: '#123456' }
  assertEqual(byId(toSh3d(doc).xml, 'rug').attrs.color, 'FF123456', 'its own color')
})

test('worktops: an L-shaped worktop is two boxes, one per rectangle, not one over the rectangle around it', () => {
  const doc = example('05-victorian-semi')
  doc.items = doc.items.filter(i => i.type !== 'kitchenSink') // its sink would be cut out of the worktop
  const { xml, notes } = toSh3d(doc)
  const a = byId(xml, 'worktop').attrs, b = byId(xml, 'worktop-2').attrs
  const dims = [a, b].map(p => [Number(p.width), Number(p.depth)].map(Math.round)).sort()
  assertEqual(dims, [[260, 60], [60, 136]], 'the two rectangles, in cm')
  assert(notes.some(n => /2 plain boxes side by side.*: worktop$/.test(n)), `no note: ${notes.join(' | ')}`)
})

test('worktops: one turned on the plan is a box per rectangle however its corners are rounded; one with a corner cut off is one box round it', () => {
  const shapes = { rectangle: [[0, 0], [2, 0], [2, 0.6], [0, 0.6]], L: [[0, 0], [3, 0], [3, 0.6], [0.6, 0.6], [0.6, 2], [0, 2]] }
  for (const [name, ring] of Object.entries(shapes)) for (const turn of [17, 30, 45, 200]) for (const places of [3, 4, 6, 12]) {
    const c = Math.cos(turn * Math.PI / 180), s = Math.sin(turn * Math.PI / 180)
    const { rects, exact } = worktopPieces(ring.map(([x, y]) => [x * c - y * s + 1.2345, x * s + y * c].map(v => Number(v.toFixed(places)))))
    const what = `${name} turned ${turn} degrees, ${places} decimals`
    assertEqual([exact, rects.length], [true, name === 'L' ? 2 : 1], what)
    const area = rects.reduce((sum, r) => sum + r.width * r.depth, 0)
    assert(Math.abs(area - (name === 'L' ? 2.64 : 1.2)) < 0.01, `${what}: ${area} m²`)
  }
  assertEqual(worktopPieces([[0, 0], [2, 0], [2, 0.55], [1.95, 0.6], [0, 0.6]]).exact, false, 'a corner cut off by 50 mm')
  assertEqual(worktopPieces([[0, 0], [3, 0], [3, 0.66], [0, 0.6]]).exact, false, 'a taper of 60 mm')
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6)
  const strip = worktopPieces([[0, 0], [3, 0], [3, 0.012], [0, 0.012]].map(([x, y]) => [x * c - y * s, x * s + y * c]))
  assertEqual([strip.exact, strip.rects.map(r => [r.width, r.depth])], [true, [[3, 0.012]]], 'an exact 12 mm strip')
})

test('stairs: a landing written as a box takes the staircase\'s wood color when the stair has none', () => {
  const doc = example('06-modern-open-plan-house')
  const landings = [...toSh3d(doc).xml.matchAll(/<pieceOfFurniture [^>]*catalogId='eTeks#texturableBox'[^>]*>/g)].map(m => m[0]).filter(s => /name='Staircase'/.test(s))
  assert(landings.length === 2, `expected 2 landings, found ${landings.length}`)
  assert(landings.every(s => /color='FF92540B'/.test(s)), landings.join('\n'))
})

test('items: a dishwasher with no color of its own is shown in stainless steel gray, and says so', () => {
  const doc = example('07-city-apartment')
  const { xml, notes } = toSh3d(doc)
  assertEqual(byId(xml, 'dishwasher').attrs.color, 'FFB4B8BC', 'the shown color')
  assert(notes.some(n => /^The dishwasher has no color of its own.*: dishwasher$/.test(n)), `no note: ${notes.join(' | ')}`)
  doc.items.find(i => i.id === 'dishwasher').finish = { color: '#123456' }
  assertEqual(byId(toSh3d(doc).xml, 'dishwasher').attrs.color, 'FF123456', 'its own color')
})

test('items: a wall-hung television is a dark box, not the catalogue television on its foot; a television on a stand is', () => {
  const doc = example('07-city-apartment')
  const { xml, notes } = toSh3d(doc)
  const tv = byId(xml, 'tv').attrs
  assert(!/flatTV/.test(tv.catalogId ?? ''), `written as ${tv.catalogId}`)
  assertEqual(tv.color, 'FF1E1E1E', 'the screen color')
  assert(notes.some(n => /no wall-hung television.*: tv$/.test(n)), `no note: ${notes.join(' | ')}`)
  // a plain box says nothing of what it is, so it reads back as a general item
  assertEqual(toOfp(xml).ofp.items.find(i => i.id === 'tv').type, 'other', 'read back as a general item')
  const stand = { ...doc.items.find(i => i.id === 'tv'), id: 'tv-stand', type: 'tvStand', host: undefined, elevation: undefined, position: [8, 4] }
  delete stand.host
  doc.items.push(stand)
  const s = toSh3d(doc).xml
  assertEqual(byId(s, 'tv-stand').attrs.catalogId, 'eTeks#flatTV', 'a television on a stand')
  assertEqual(toOfp(s).ofp.items.find(i => i.id === 'tv-stand').type, 'tvStand', 'read back as a television on a stand')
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
