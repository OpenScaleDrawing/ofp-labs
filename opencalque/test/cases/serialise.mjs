// The document id and the text of each output come from src/, so a page that
// converts in a browser writes the same bytes as the command line.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toOfpCommand, toOpenCalqueCommand } from '../../bin/commands.mjs'
import { sha256 } from '../../bin/spec.mjs'
import { serialiseOfp, toOfp } from '../../src/to-ofp.mjs'
import { assemble, docIdFromHash, serialiseOpenCalque, toOpenCalque } from '../../src/to-opencalque.mjs'
import { SAMPLES_DIR, equal, example, ok, sample, spec } from '../lib.mjs'

export default [
  {
    name: 'a document id is "doc_" and the first ten hex digits of the hash, which must be lowercase hex',
    run() {
      equal(docIdFromHash('0123456789abcdef'), 'doc_0123456789', 'id')
      for (const bad of ['0123456789ABCDEF', '0123abc', 'not hex at all!', undefined]) {
        let threw = false
        try {
          docIdFromHash(bad)
        } catch (e) {
          threw = e instanceof TypeError
        }
        ok(threw, `${JSON.stringify(bad)} was taken as a hash`)
      }
      equal(serialiseOfp({ a: [1] }), '{\n  "a": [\n    1\n  ]\n}\n', 'serialiseOfp')
      equal(serialiseOpenCalque({ a: [1] }), '{\n  "a": [\n    1\n  ]\n}\n', 'serialiseOpenCalque')
    },
  },
  {
    name: 'the command line writes what serialiseOfp, serialiseOpenCalque and docIdFromHash give',
    async run() {
      const s = await spec()
      const dir = mkdtempSync(join(tmpdir(), 'ocofp-'))
      const log = console.error
      console.error = () => {}
      try {
        const ofpOut = join(dir, 'house.ofp.json')
        const a = toOfpCommand({ _: [join(SAMPLES_DIR, 'house.opencalque')], o: ofpOut }, s)
        const ocOut = join(dir, 'room.opencalque')
        const input = join(s.examples, '01-single-room.json')
        const b = toOpenCalqueCommand({ _: [input], o: ocOut }, s)
        console.error = log
        equal([a, b], [0, 0], 'exit codes')
        equal(readFileSync(ofpOut, 'utf8'), serialiseOfp(toOfp(sample('house')).ofp), 'OFP bytes')
        const id = docIdFromHash(sha256(Buffer.from('01-single-room.json', 'utf8')))
        const expected = serialiseOpenCalque(assemble(toOpenCalque(await example('01-single-room')), id))
        equal(readFileSync(ocOut, 'utf8'), expected, 'OpenCalque bytes')
        ok(JSON.parse(expected).id === id, 'precondition: the id is the one hashed from the file name')
      } finally {
        console.error = log
        rmSync(dir, { recursive: true, force: true })
      }
    },
  },
]
