import { checkOfp, checkOpenCalque } from '../../src/checks.mjs'
import { clone, equal, example, exampleNames, ok, sample, SAMPLE_NAMES, spec } from '../lib.mjs'

// Each sample, raised to the current version so that only the doctoring fails.
const current = (name) => ({ ...sample(name), version: 19 })
const first = (doc, test) => Object.values(doc.nodes).find(test)

async function failsWith(doc, pattern) {
  const { ok: passed, errors } = checkOpenCalque(doc, await spec())
  ok(!passed, `expected a failure matching ${pattern}, but the check passed`)
  ok(errors.some((e) => pattern.test(e)), `expected an error matching ${pattern}, got:\n${errors.join('\n')}`)
}

const doctored = [
  ['a bad order key', (doc) => { first(doc, (n) => n.type === 'wall').order = 'a10' }, /integrity: Node .*: "a10" is not an order key/],
  ['an unknown layer', (doc) => { first(doc, (n) => n.type === 'wall').layer = 'nowhere' }, /integrity: Node .*: unknown layer "nowhere"/],
  ['no page', (doc) => {
    const page = first(doc, (n) => n.type === 'page')
    page.type = 'component'
  }, /integrity: Document has no page/],
  ['a key that differs from its id', (doc) => { first(doc, (n) => n.type === 'wall').id = 'elsewhere' }, /integrity: Node key ".*" does not match its id "elsewhere"/],
  ['a wall whose parent is a wall', (doc) => {
    const [a, b] = Object.values(doc.nodes).filter((n) => n.type === 'wall')
    b.parent = a.id
  }, /integrity: Node .*: parent must be an existing page, component or group/],
  ['a wall on a page that has levels', (doc) => {
    const page = first(doc, (n) => n.type === 'page')
    doc.nodes.level_x = { id: 'level_x', type: 'level', parent: page.id, order: 'a0', height: 2500 }
  }, /integrity: Node .*: on page ".*", which holds levels and so holds only its levels/],
  ['a door with type "Opening Only"', (doc) => { first(doc, (n) => n.kind === 'arch.door').props.type = 'Opening Only' }, /props: Node .*: arch\.door "type" is "Opening Only", not one of/],
  ['a door with hinge "left"', (doc) => { first(doc, (n) => n.kind === 'arch.door').props.hinge = 'left' }, /props: Node .*: arch\.door "hinge" is "left", not one of/],
  ['a door width that is a string', (doc) => { first(doc, (n) => n.kind === 'arch.door').props.width = '900' }, /props: Node .*: arch\.door "width" is "900", not a number/],
  ['a prop the kind does not define', (doc) => { first(doc, (n) => n.kind === 'arch.door').props.swing = 90 }, /props: Node .*: arch\.door has no parameter "swing"/],
  ['an unknown kind', (doc) => { first(doc, (n) => n.kind === 'arch.door').kind = 'arch.portal' }, /props: Node .*: unknown kind "arch\.portal"/],
]

export default [
  ...SAMPLE_NAMES.map((name) => ({
    name: `${name} fails only on its version, and passes at 19`,
    async run() {
      const s = await spec()
      const { errors } = checkOpenCalque(sample(name), s)
      equal(errors, ['schema: /version must be equal to constant'], `${name} as shipped`)
      const raised = checkOpenCalque(current(name), s)
      equal(raised.errors, [], `${name} at version 19`)
    },
  })),
  ...doctored.map(([what, doctor, pattern]) => ({
    name: `a doctored studio fails: ${what}`,
    async run() {
      const doc = clone(current('studio'))
      doctor(doc)
      await failsWith(doc, pattern)
    },
  })),
  {
    name: "OFP's examples pass checkOfp, and one without `openfloorplan` fails",
    async run() {
      const s = await spec()
      const names = await exampleNames()
      equal(names.length, 4, 'number of OFP examples')
      for (const name of names) {
        const doc = await example(name)
        const result = checkOfp(doc, s)
        equal(result.errors, [], `${name} passes`)
        delete doc.openfloorplan
        ok(!checkOfp(doc, s).ok, `${name} without openfloorplan fails`)
      }
    },
  },
]
