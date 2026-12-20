// Reads the Home.xml of a Sweet Home 3D file, in a browser or in Node, with
// nothing but web platform APIs (DecompressionStream, TextDecoder).
//
// A .sh3d is a zip. The reader works from the central directory, inflates
// only Home.xml, stops inflating as soon as the output passes the cap,
// checks Home.xml's size and CRC-32, and counts the other files the zip
// holds (models, textures, icons), which are not read. A bare Home.xml (an
// XML file whose root element is <home>) is read too.
//
// Sweet Home 3D is recognised only by a positive mark: a zip with a
// Home.xml entry, or XML whose root element is <home>. A zip whose only
// home is the older serialised `Home` entry is an old Sweet Home 3D file,
// which is not read. Anything else is not Sweet Home 3D.

export class NotSh3d extends Error { constructor (m = 'not a Sweet Home 3D file') { super(m); this.name = 'NotSh3d' } }
export class OldSh3d extends Error { constructor (m = 'a Sweet Home 3D file saved only in the older serialised form') { super(m); this.name = 'OldSh3d' } }
export class Damaged extends Error { constructor (m = 'a damaged zip') { super(m); this.name = 'Damaged' } }
export class TooLarge extends Error {
  constructor (limit) { super(`Home.xml is larger than ${limit} bytes`); this.name = 'TooLarge'; this.limit = limit }
}

export const MAX_HOME_BYTES = 20_000_000

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, ZIP64_LOCATOR = 0x07064b50
const ascii = s => Uint8Array.from(s, c => c.charCodeAt(0))
const HOME_XML = ascii('Home.xml'), HOME = ascii('Home'), CONTENT_DIGESTS = ascii('ContentDigests')
const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

const asBytes = b => b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : null

export const isZip = bytes => bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4

// The zip's central directory: [{ name (bytes), dir, encrypted, method, crc,
// packedSize, size, localAt }]. Throws Damaged on anything it cannot vouch
// for, zip64 and multi-disk zips included.
export function listZip (input) {
  const bytes = asBytes(input)
  if (!bytes) throw new TypeError('listZip takes bytes')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = at => view.getUint16(at, true), u32 = at => view.getUint32(at, true)
  // the last end record whose comment reaches the end of the file; failing
  // that, the last end record
  let endAt = -1, loose = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (u32(i) !== END) continue
    if (loose < 0) loose = i
    if (i + 22 + u16(i + 20) === bytes.length) { endAt = i; break }
  }
  if (endAt < 0) endAt = loose
  if (endAt < 0) throw new Damaged('no end of central directory')
  if (endAt >= 20 && u32(endAt - 20) === ZIP64_LOCATOR) throw new Damaged('zip64 is not read')
  const disk = u16(endAt + 4), cdDisk = u16(endAt + 6), onDisk = u16(endAt + 8), count = u16(endAt + 10)
  const cdSize = u32(endAt + 12), cdAt = u32(endAt + 16)
  if (count === 0xffff || cdSize === 0xffffffff || cdAt === 0xffffffff) throw new Damaged('zip64 is not read')
  if (disk !== 0 || cdDisk !== 0 || onDisk !== count) throw new Damaged('multi-disk zips are not read')
  if (cdAt + cdSize > endAt) throw new Damaged('central directory out of bounds')
  const entries = []
  let p = cdAt
  for (let n = 0; n < count; n++) {
    if (p + 46 > endAt || u32(p) !== CENTRAL) throw new Damaged('bad central directory')
    const flags = u16(p + 8), method = u16(p + 10)
    const crc = u32(p + 16), packedSize = u32(p + 20), size = u32(p + 24)
    const nameLen = u16(p + 28), extraLen = u16(p + 30), commentLen = u16(p + 32)
    const localAt = u32(p + 42)
    if (p + 46 + nameLen + extraLen + commentLen > endAt) throw new Damaged('bad central directory')
    const name = bytes.slice(p + 46, p + 46 + nameLen)
    for (let e = p + 46 + nameLen; e + 4 <= p + 46 + nameLen + extraLen; e += 4 + u16(e + 2)) {
      if (u16(e) === 0x0001) throw new Damaged('zip64 is not read')
    }
    if (packedSize === 0xffffffff || size === 0xffffffff || localAt === 0xffffffff) throw new Damaged('zip64 is not read')
    entries.push({ name, dir: name.length > 0 && name[name.length - 1] === 0x2f, encrypted: (flags & 0x41) !== 0 || method === 99, method, crc, packedSize, size, localAt })
    p += 46 + nameLen + extraLen + commentLen
  }
  if (entries.some(e => e.encrypted)) throw new Damaged('encrypted zips are not read')
  return entries
}

// The number of files a .sh3d holds besides its home: every entry other
// than Home.xml, Home, ContentDigests and directories, each name once.
export function embeddedCount (entries) {
  const names = new Set()
  for (const e of entries) {
    if (e.dir || sameBytes(e.name, HOME_XML) || sameBytes(e.name, HOME) || sameBytes(e.name, CONTENT_DIGESTS)) continue
    names.add(String.fromCharCode(...e.name))
  }
  return names.size
}

// The report entry for n embedded files, which are not carried: one
// file-level loss. None for 0.
export const embeddedEntry = n => n > 0 ? { kind: 'lost', fileLevel: true, text: `${n} embedded files (models, textures, icons) not carried` } : null

// Whether text is XML whose root element is <home>.
export function isHomeXml (text) {
  let s = text.replace(/^\uFEFF/, '')
  for (;;) {
    s = s.trimStart()
    if (s.startsWith('<?')) { const at = s.indexOf('?>'); if (at < 0) return false; s = s.slice(at + 2); continue }
    if (s.startsWith('<!--')) { const at = s.indexOf('-->'); if (at < 0) return false; s = s.slice(at + 3); continue }
    if (/^<!DOCTYPE/i.test(s)) {
      const bracket = s.indexOf('['), close = s.indexOf('>')
      const at = bracket >= 0 && bracket < close ? s.indexOf(']>', bracket) + 1 : close
      if (at <= 0) return false
      s = s.slice(at + 1)
      continue
    }
    return /^<home[\s/>]/.test(s)
  }
}

// Inflates raw deflate data, stopping as soon as the output passes cap.
async function inflate (packed, cap) {
  const ds = new globalThis.DecompressionStream('deflate-raw')
  const writer = ds.writable.getWriter()
  // Not awaited: the writer finishes only as the reader drains it, and
  // rejects when the reader cancels.
  writer.write(packed).catch(() => {})
  writer.close().catch(() => {})
  const reader = ds.readable.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    let r
    try {
      r = await reader.read()
    } catch (e) {
      throw new Damaged(`Home.xml does not inflate (${e.message})`)
    }
    if (r.done) break
    total += r.value.length
    if (total > cap) {
      reader.cancel().catch(() => {})
      throw new TooLarge(cap)
    }
    chunks.push(r.value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}

let crcTable
export function crc32 (bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const utf8 = bytes => new TextDecoder('utf-8').decode(bytes)

// bytes: a Uint8Array or ArrayBuffer of a .sh3d or a bare Home.xml.
// Returns { xml, embedded }: Home.xml's text and the number of embedded
// files. Throws NotSh3d, OldSh3d, Damaged or TooLarge.
export async function readSh3d (input, { maxHomeBytes = MAX_HOME_BYTES } = {}) {
  const bytes = asBytes(input)
  if (!bytes) throw new TypeError('readSh3d takes bytes')
  if (!isZip(bytes)) {
    if (bytes.length > maxHomeBytes) throw new TooLarge(maxHomeBytes)
    const xml = utf8(bytes)
    if (!isHomeXml(xml)) throw new NotSh3d()
    return { xml, embedded: 0 }
  }
  const entries = listZip(bytes)
  const homes = entries.filter(e => sameBytes(e.name, HOME_XML))
  if (!homes.length) {
    if (entries.some(e => sameBytes(e.name, HOME))) throw new OldSh3d()
    throw new NotSh3d()
  }
  const home = homes.at(-1)
  if (home.size > maxHomeBytes) throw new TooLarge(maxHomeBytes)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (home.localAt + 30 > bytes.length || view.getUint32(home.localAt, true) !== LOCAL) throw new Damaged('no local header for Home.xml')
  const dataAt = home.localAt + 30 + view.getUint16(home.localAt + 26, true) + view.getUint16(home.localAt + 28, true)
  if (dataAt + home.packedSize > bytes.length) throw new Damaged('Home.xml is cut short')
  const packed = bytes.subarray(dataAt, dataAt + home.packedSize)
  let data
  if (home.method === 0) {
    if (packed.length > maxHomeBytes) throw new TooLarge(maxHomeBytes)
    data = packed
  } else if (home.method === 8) {
    data = await inflate(packed, maxHomeBytes)
  } else throw new Damaged(`Home.xml uses compression method ${home.method}, which is not read`)
  if (data.length !== home.size) throw new Damaged(`Home.xml has ${data.length} bytes, expected ${home.size}`)
  if (crc32(data) !== home.crc) throw new Damaged('Home.xml fails its CRC check')
  return { xml: utf8(data), embedded: embeddedCount(entries) }
}
