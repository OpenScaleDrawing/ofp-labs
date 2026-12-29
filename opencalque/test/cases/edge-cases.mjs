import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { outreachCheck } from '../../bin/commands.mjs'
import { checkOfp, checkOpenCalque } from '../../src/checks.mjs'
import { assemble, toOpenCalque } from '../../src/to-opencalque.mjs'
import { toOfp } from '../../src/to-ofp.mjs'
import { equal, ok, spec } from '../lib.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

// One wall along x, 4 m, with the openings given.
const room = (openings) => ({
  openfloorplan: '0.0.1',
  walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.2 }],
  openings,
})
const written = (ofp) => {
  const lists = toOpenCalque(ofp)
  return { lists, doc: assemble(lists, 'doc_test') }
}

// A drawing of one wall and one opening, straight from OpenCalque.
const drawing = (opening) => ({
  format: 'opencalque', version: 18, id: 'doc_test', name: 'Test', unit: 'mm',
  layers: { l: { id: 'l', name: 'Walls', order: 'a0' } },
  nodes: {
    p: { id: 'p', type: 'page', parent: null, order: 'a0' },
    w: { id: 'w', type: 'wall', parent: 'p', order: 'a0', layer: 'l', a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thickness: 200 },
    o: { id: 'o', type: 'parametric', parent: 'p', order: 'a1', layer: 'l', x: 1000, y: 0, ...opening },
  },
})

export default [
  {
    name: 'garage doors are written shut, as pocket doors, reported, and read back as what they were; a pocket door stays one',
    async run() {
      const checks = await spec()
      for (const [operation, words] of [['verticalSliding', 'an up-and-over door'], ['rollUp', 'a roll-up door']]) {
        const { lists, doc } = written(room([
          { id: 'garage', wall: 'w', kind: 'door', position: 1.5, width: 2.6, height: 2.2, operation, swingSide: 'right' },
        ]))
        equal(doc.nodes.garage.props.type, 'Pocket', `${operation}: a panel within the wall`)
        ok(lists.losses.some((l) => l.startsWith(`garage: ${words}: OpenCalque has no such door, so it is drawn shut`)), `${operation}: reported, got ${lists.losses.join(' | ')}`)
        equal(checkOpenCalque(doc, checks).errors, [], `${operation}: valid OpenCalque`)
        const { ofp } = toOfp(doc)
        const back = ofp.openings.find((o) => o.id === 'garage')
        equal([back.operation, back.width, back.hingeEnd], [operation, 2.6, undefined], `${operation}: read back`)
        equal(checkOfp(ofp, checks).errors, [], `${operation}: valid OFP`)
      }
      const { doc } = written(room([{ id: 'pocket', wall: 'w', kind: 'door', position: 1.5, width: 0.8, operation: 'pocket' }]))
      equal([doc.nodes.pocket.meta, toOfp(doc).ofp.openings[0].operation], [undefined, 'pocket'], 'a pocket door')
    },
  },
  {
    name: 'windows OpenCalque has no type for are written shut, as fixed windows, and reported',
    async run() {
      const words = { topHung: 'a top-hung window', bottomHung: 'a bottom-hung window', pivot: 'a pivot window', verticalSliding: 'a vertical sliding (sash) window' }
      for (const operation of ['topHung', 'bottomHung', 'pivot', 'verticalSliding']) {
        const { lists, doc } = written(room([{ id: 'win', wall: 'w', kind: 'window', position: 2, width: 1, operation }]))
        const props = doc.nodes.win.props
        equal([props.type, props.angle], ['Fixed', undefined], `${operation}: type and angle`)
        ok(lists.losses.some((l) => l.startsWith(`win: ${words[operation]}:`) && /fixed/.test(l)), `${operation}: reported\n${lists.losses.join('\n')}`)
        equal(checkOpenCalque(doc, await spec()).errors, [], `${operation}: output passes`)
      }
    },
  },
  {
    name: "a casement's hinge follows hingeEnd, not swingSide, OFP to OpenCalque",
    run() {
      const cases = [['start', 'left', 180, 'Right'], ['start', 'right', 0, 'Left'], ['end', 'left', 180, 'Left'], ['end', 'right', 0, 'Right']]
      for (const [hingeEnd, swingSide, rotation, hinge] of cases) {
        const { doc } = written(room([{ id: 'win', wall: 'w', kind: 'window', position: 2, width: 1, operation: 'sideHung', leaves: 1, hingeEnd, swingSide }]))
        const node = doc.nodes.win
        equal([node.rotation ?? 0, node.props.hinge], [rotation, hinge], `hingeEnd ${hingeEnd}, swingSide ${swingSide}`)
      }
    },
  },
  {
    name: "a casement of an odd number of panes keeps its hinge side, OpenCalque to OFP and back",
    run() {
      for (const [hinge, rotation, hingeEnd] of [['Left', 0, 'start'], ['Right', 0, 'end'], ['Left', 180, 'end'], ['Right', 180, 'start']]) {
        const doc = drawing({ kind: 'arch.window', props: { width: 1000, panes: 1, hinge, angle: 45 }, rotation })
        if (rotation === 180) doc.nodes.o.x = 2000
        const win = toOfp(doc).ofp.openings[0]
        equal(win.hingeEnd, hingeEnd, `hinge ${hinge} at ${rotation}`)
        const back = written({ ...toOfp(doc).ofp }).doc.nodes.o
        equal(back.props.hinge, hinge, `hinge ${hinge} at ${rotation}, back`)
      }
    },
  },
  {
    name: "a glazed sliding door's direction (`slide` ↔ hingeEnd) is kept both ways",
    run() {
      const { doc } = written(room([{ id: 'd', wall: 'w', kind: 'door', position: 2, width: 1.8, operation: 'sliding', leaves: 2, hingeEnd: 'end', swingSide: 'right' }]))
      equal(doc.nodes.d.props.slide, 'Right', 'slides towards the end jamb, its own x = width')
      const back = toOfp(doc).ofp.openings[0]
      equal(back.hingeEnd, 'end', 'back')
    },
  },
  {
    name: 'an OFP file with nothing in it still makes a drawing OpenCalque accepts',
    async run() {
      for (const ofp of [{ openfloorplan: '0.0.1' }, { openfloorplan: '0.0.1', levels: [{ id: 'g' }] }]) {
        equal(checkOpenCalque(written(ofp).doc, await spec()).errors, [], JSON.stringify(ofp))
      }
    },
  },
  {
    name: 'a lowest level not at 0 is reported',
    run() {
      const { lists } = written({ openfloorplan: '0.0.1', levels: [{ id: 'basement', elevation: -2.7, height: 2.4 }, { id: 'ground', elevation: 0 }] })
      ok(lists.losses.some((l) => /^basement: the lowest level is at -2\.7 m/.test(l)), lists.losses.join('\n'))
    },
  },
  {
    name: 'ids that are not OFP ids get distinct replacements',
    async run() {
      const doc = drawing({ kind: 'arch.door', props: { width: 900 } })
      doc.nodes['a b'] = { id: 'a b', type: 'annotation', parent: 'p', order: 'a2', layer: 'l', a: { x: 0, y: 0 }, b: { x: 500, y: 500 }, text: 'one' }
      doc.nodes['c d'] = { id: 'c d', type: 'annotation', parent: 'p', order: 'a3', layer: 'l', a: { x: 0, y: 900 }, b: { x: 500, y: 1500 }, text: 'two' }
      const { ofp } = toOfp(doc)
      const ids = [...ofp.shapes, ...ofp.labels].map((e) => e.id)
      equal(new Set(ids).size, ids.length, `distinct ids: ${ids.join(', ')}`)
      equal(checkOfp(ofp, await spec()).errors, [], 'output passes')
    },
  },
  {
    name: 'outreach --check fails when an SVG is not the one renders.json records',
    async run() {
      const s = await spec()
      const dir = mkdtempSync(join(tmpdir(), 'ocofp-'))
      try {
        cpSync(join(ROOT, 'outreach'), dir, { recursive: true })
        equal(outreachCheck(s, dir), 0, 'an untouched copy passes')
        writeFileSync(join(dir, 'from-opencalque', 'house.svg'), '<svg/>')
        equal(outreachCheck(s, dir), 1, 'a replaced SVG fails')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  },
  {
    name: 'the third-party notices list each file that follows OpenCalque',
    run() {
      const notices = readFileSync(join(ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8')
      for (const path of ['vendor/opencalque/document.schema.json', 'samples/opencalque/', 'src/checks.mjs', 'src/tables.mjs', 'src/adapter.mjs', 'src/frame.mjs', 'src/to-ofp.mjs', 'outreach/from-opencalque/']) {
        ok(notices.includes(path), `${path} is not in THIRD-PARTY-NOTICES.md`)
      }
    },
  },
  {
    name: 'a door or a window standing in no wall is kept in the extension, reported, and comes back',
    async run() {
      const doc = drawing({ kind: 'arch.door', props: { width: 900, flip: true }, y: 2000, rotation: 30 })
      doc.nodes.free = { id: 'free', type: 'parametric', parent: 'p', order: 'a2', layer: 'l', kind: 'arch.window', props: { width: 1200 }, x: 500, y: -2500 }
      const { ofp, losses } = toOfp(doc)
      equal(ofp.openings ?? [], [], 'no OFP opening')
      equal((ofp.extensions.opencalque.unhosted ?? []).map((n) => [n.id, n.kind]), [['o', 'arch.door'], ['free', 'arch.window']], 'kept in the extension')
      for (const [id, kind] of [['o', 'arch.door'], ['free', 'arch.window']]) ok(losses.some((l) => l.startsWith(`${id}: ${kind} standing in no wall`)), `${id} reported\n${losses.join('\n')}`)
      const back = written(ofp).doc
      equal([back.nodes.o.kind, back.nodes.o.x, back.nodes.o.y, back.nodes.o.rotation, back.nodes.o.props.flip], ['arch.door', 1000, 2000, 30, true], 'the door back')
      equal([back.nodes.free.kind, back.nodes.free.x, back.nodes.free.y], ['arch.window', 500, -2500], 'the window back')
      equal(checkOpenCalque(back, await spec()).errors, [], 'back passes')
    },
  },
  {
    name: "a wall's own height carries both ways, and a wall with none gets none",
    run() {
      const doc = drawing({ kind: 'arch.door', props: { width: 900 } })
      doc.nodes.w.height = 3000
      doc.nodes.w2 = { id: 'w2', type: 'wall', parent: 'p', order: 'a2', layer: 'l', a: { x: 0, y: 2000 }, b: { x: 4000, y: 2000 }, thickness: 200 }
      const { ofp } = toOfp(doc)
      equal(ofp.walls.map((w) => [w.id, w.height]), [['w', 3], ['w2', undefined]], 'to OFP')
      const back = written(ofp).doc
      equal([back.nodes.w.height, back.nodes.w2.height], [3000, undefined], 'back')
    },
  },
]
