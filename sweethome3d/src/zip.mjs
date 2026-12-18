// Reads and writes zip files with node:zlib only.
//
// The writer deflates every entry, puts sizes and CRCs in the local headers
// (no data descriptors) and stamps a fixed time, so the same entries always
// give the same bytes. The reader works from the central directory, so it
// also reads zips that use data descriptors (as Java writes them), and checks
// every entry's CRC and size. No zip64, no encryption.

import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50
const DOS_TIME = 0 // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1 // 1980-01-01

export const isZip = bytes => bytes.length >= 4 && bytes.readUInt32LE(0) === LOCAL

// entries: [{ name, data: Buffer | string }], written in the order given.
export function writeZip (entries) {
  const locals = [], centrals = []
  let offset = 0
  for (const { name, data } of entries) {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')
    const nameBytes = Buffer.from(name, 'utf8')
    const flags = /^[\x20-\x7e]*$/.test(name) ? 0 : 0x0800 // UTF-8 names
    const packed = deflateRawSync(raw, { level: 9 })
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOCAL, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(DOS_TIME, 10)
    local.writeUInt16LE(DOS_DATE, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(CENTRAL, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(DOS_TIME, 12)
    central.writeUInt16LE(DOS_DATE, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(packed.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, packed)
    centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + packed.length
  }
  const dir = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(END, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, dir, end])
}

// Returns a Map of entry name -> Buffer. Throws on anything damaged.
export function readZip (bytes) {
  let endAt = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (bytes.readUInt32LE(i) === END) { endAt = i; break }
  }
  if (endAt < 0) throw new Error('not a zip: no end of central directory')
  const count = bytes.readUInt16LE(endAt + 10)
  let p = bytes.readUInt32LE(endAt + 16)
  const out = new Map()
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || bytes.readUInt32LE(p) !== CENTRAL) throw new Error('damaged zip: bad central directory')
    const flags = bytes.readUInt16LE(p + 8)
    const method = bytes.readUInt16LE(p + 10)
    const crc = bytes.readUInt32LE(p + 16)
    const packedSize = bytes.readUInt32LE(p + 20)
    const size = bytes.readUInt32LE(p + 24)
    const nameLen = bytes.readUInt16LE(p + 28), extraLen = bytes.readUInt16LE(p + 30), commentLen = bytes.readUInt16LE(p + 32)
    const localAt = bytes.readUInt32LE(p + 42)
    const name = bytes.subarray(p + 46, p + 46 + nameLen).toString(flags & 0x0800 ? 'utf8' : 'latin1')
    p += 46 + nameLen + extraLen + commentLen
    if (flags & 1) throw new Error(`${name}: encrypted entries are not read`)
    if (packedSize === 0xffffffff || localAt === 0xffffffff) throw new Error(`${name}: zip64 is not read`)
    if (bytes.readUInt32LE(localAt) !== LOCAL) throw new Error(`damaged zip: no local header for ${name}`)
    const dataAt = localAt + 30 + bytes.readUInt16LE(localAt + 26) + bytes.readUInt16LE(localAt + 28)
    const packed = bytes.subarray(dataAt, dataAt + packedSize)
    if (packed.length !== packedSize) throw new Error(`damaged zip: ${name} is cut short`)
    let data
    if (method === 0) data = Buffer.from(packed)
    else if (method === 8) {
      try { data = inflateRawSync(packed) } catch (e) { throw new Error(`damaged zip: ${name} does not inflate (${e.message})`) }
    } else throw new Error(`${name}: compression method ${method} is not read`)
    if (data.length !== size) throw new Error(`damaged zip: ${name} has ${data.length} bytes, expected ${size}`)
    if (crc32(data) !== crc) throw new Error(`damaged zip: ${name} fails its CRC check`)
    if (!name.endsWith('/')) out.set(name, data)
  }
  return out
}
