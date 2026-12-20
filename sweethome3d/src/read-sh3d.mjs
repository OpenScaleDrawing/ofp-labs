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
// which is not read. Anything else is not Sweet Home 3D. Zip64 and encrypted
// zips are refused as damaged, but only once their marks say Sweet Home 3D.

export class NotSh3d extends Error { constructor (m = 'not a Sweet Home 3D file') { super(m); this.name = 'NotSh3d' } }
export class OldSh3d extends Error { constructor (m = 'a Sweet Home 3D file saved only in the older serialised form') { super(m); this.name = 'OldSh3d' } }
export class Damaged extends Error { constructor (m = 'a damaged zip') { super(m); this.name = 'Damaged' } }
export class TooLarge extends Error {
  constructor (limit) { super(`Home.xml is larger than ${limit} bytes`); this.name = 'TooLarge'; this.limit = limit }
}

export const MAX_HOME_BYTES = 20_000_000

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, ZIP64_LOCATOR = 0x07064b50, ZIP64_END = 0x06064b50
const ascii = s => Uint8Array.from(s, c => c.charCodeAt(0))
const HOME_XML = ascii('Home.xml'), HOME = ascii('Home'), CONTENT_DIGESTS = ascii('ContentDigests')
const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

const asBytes = b => b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : null

export const isZip = bytes => bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4

// The zip's central directory: [{ name (bytes), dir, encrypted, zip64,
// method, crc, packedSize, size, localAt }], with zip64 directories read too,
// so the caller can look for its marks first. Encryption and zip64 are
// flagged on each entry, not refused here: readSh3d refuses them only in a
// zip that is Sweet Home 3D by its marks. Throws Damaged for a directory it
// cannot read at all, multi-disk zips included.
export function listZip (input) {
  const bytes = asBytes(input)
  if (!bytes) throw new TypeError('listZip takes bytes')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = at => view.getUint16(at, true), u32 = at => view.getUint32(at, true)
  const u64 = at => {
    const v = view.getBigUint64(at, true)
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Damaged('zip64 value out of range')
    return Number(v)
  }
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
  let disk = u16(endAt + 4), cdDisk = u16(endAt + 6), onDisk = u16(endAt + 8), count = u16(endAt + 10)
  let cdSize = u32(endAt + 12), cdAt = u32(endAt + 16)
  let limit = endAt, zip64 = false
  if (endAt >= 20 && u32(endAt - 20) === ZIP64_LOCATOR) {
    const recordAt = u64(endAt - 20 + 8)
    if (recordAt + 56 > endAt - 20 || u32(recordAt) !== ZIP64_END) throw new Damaged('no zip64 end of central directory')
    disk = u32(recordAt + 16); cdDisk = u32(recordAt + 20); onDisk = u64(recordAt + 24); count = u64(recordAt + 32)
    cdSize = u64(recordAt + 40); cdAt = u64(recordAt + 48)
    limit = recordAt
    zip64 = true
  } else if (count === 0xffff || cdSize === 0xffffffff || cdAt === 0xffffffff) throw new Damaged('a zip64 end record with no zip64 locator')
  if (disk !== 0 || cdDisk !== 0 || onDisk !== count) throw new Damaged('multi-disk zips are not read')
  if (cdAt + cdSize > limit) throw new Damaged('central directory out of bounds')
  const entries = []
  let p = cdAt
  for (let n = 0; n < count; n++) {
    if (p + 46 > limit || u32(p) !== CENTRAL) throw new Damaged('bad central directory')
    const flags = u16(p + 8), method = u16(p + 10)
    const crc = u32(p + 16), packedSize = u32(p + 20), size = u32(p + 24)
    const nameLen = u16(p + 28), extraLen = u16(p + 30), commentLen = u16(p + 32)
    const localAt = u32(p + 42)
    if (p + 46 + nameLen + extraLen + commentLen > limit) throw new Damaged('bad central directory')
    const name = bytes.slice(p + 46, p + 46 + nameLen)
    let entry64 = zip64 || packedSize === 0xffffffff || size === 0xffffffff || localAt === 0xffffffff
    for (let e = p + 46 + nameLen; e + 4 <= p + 46 + nameLen + extraLen; e += 4 + u16(e + 2)) {
      if (u16(e) === 0x0001) entry64 = true
    }
    // bit 0: encrypted; bit 6: strong encryption; method 99: AES
    entries.push({ name, dir: name.length > 0 && name[name.length - 1] === 0x2f, encrypted: (flags & 0x41) !== 0 || method === 99, zip64: entry64, method, crc, packedSize, size, localAt })
    p += 46 + nameLen + extraLen + commentLen
  }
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

// Whether text is XML whose root element is <home>: after a byte order
// mark, whitespace, processing instructions, comments and at most one
// DOCTYPE. Linear in the text's length.
export function isHomeXml (text) {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  let doctypes = 0
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i++
    if (text.startsWith('<?', i)) { const at = text.indexOf('?>', i + 2); if (at < 0) return false; i = at + 2; continue }
    if (text.startsWith('<!--', i)) { const at = text.indexOf('-->', i + 4); if (at < 0) return false; i = at + 3; continue }
    if (/^<!DOCTYPE/i.test(text.slice(i, i + 9))) {
      if (++doctypes > 1) return false
      const close = text.indexOf('>', i)
      if (close < 0) return false
      // an internal subset opens before the declaration's first '>'
      const bracket = text.lastIndexOf('[', close)
      const at = bracket > i ? text.indexOf(']>', bracket) + 1 : close
      if (at <= 0) return false
      i = at + 1
      continue
    }
    return /^<home[\s/>]/.test(text.slice(i, i + 6))
  }
}

// Inflates raw deflate data, stopping as soon as the output passes cap.
//
// The packed data is fed in slices, each written only once the stream has
// room for it (writer.ready). Some engines inflate a whole written chunk in
// one step before the reader sees any of it, so a bomb written at once would
// be inflated whole, whatever the cap. A slice inflates to at most about a
// thousand times its size, which bounds how far the inflater can run ahead
// of the cap.
export const INFLATE_SLICE = 16 * 1024
async function inflate (packed, cap) {
  const ds = new globalThis.DecompressionStream('deflate-raw')
  const writer = ds.writable.getWriter()
  let stopped = false
  // Not awaited before reading starts: the writer makes progress only as the
  // reader drains the stream. Its rejections, once the reader cancels, are
  // caught.
  ;(async () => {
    for (let at = 0; at < packed.length; at += INFLATE_SLICE) {
      await writer.ready
      if (stopped) return
      writer.write(packed.subarray(at, at + INFLATE_SLICE)).catch(() => {})
    }
    await writer.ready
    if (!stopped) await writer.close()
  })().catch(() => {})
  const reader = ds.readable.getReader()
  const chunks = []
  let total = 0
  try {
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
  } finally {
    stopped = true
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

// UTF-8, keeping a byte order mark as the command line's reading does
const utf8 = bytes => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
// how much of an over-large bare file is read to see whether it is a home
const SNIFF_BYTES = 64 * 1024

// bytes: a Uint8Array or ArrayBuffer of a .sh3d or a bare Home.xml.
// Returns { xml, embedded }: Home.xml's text and the number of embedded
// files. Throws NotSh3d, OldSh3d, Damaged or TooLarge. A zip is judged by
// its marks before anything else: one that is not Sweet Home 3D is NotSh3d
// even when it is encrypted or zip64.
export async function readSh3d (input, { maxHomeBytes = MAX_HOME_BYTES } = {}) {
  const bytes = asBytes(input)
  if (!bytes) throw new TypeError('readSh3d takes bytes')
  if (!isZip(bytes)) {
    if (bytes.length > maxHomeBytes) {
      if (!isHomeXml(utf8(bytes.subarray(0, SNIFF_BYTES)))) throw new NotSh3d()
      throw new TooLarge(maxHomeBytes)
    }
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
  if (entries.some(e => e.encrypted)) throw new Damaged('encrypted zips are not read')
  if (entries.some(e => e.zip64)) throw new Damaged('zip64 is not read')
  // the last of two, as the command line's reading keeps it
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
