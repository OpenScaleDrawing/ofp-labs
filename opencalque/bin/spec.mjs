// Opens the OFP spec checkout this converter checks against: the OFP checks,
// the examples, and the Ajv its checks are built on. Nothing is installed here;
// the checkout brings its own node_modules (README, "Running it").

import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// The spec is pinned to OpenFloorPlan commit 3926ec8. Its schema and checks are
// byte for byte those of 6aa008d, the commit the SVG renderer pins; only two
// examples differ. A checkout is recognised by the SHA-256 of its schema and of
// each example, taken with line endings made LF, so a Windows checkout or a copy
// that is not a git checkout is recognised too. The examples are pinned because
// the outreach files are made from them.
export const SPEC_COMMIT = '3926ec8'
export const SPEC_SCHEMA = 'schema/openfloorplan-0.0.1.schema.json'
export const SPEC_SCHEMA_SHA256 = '21ce409336909c65821feef2dc6aff56253a263ee2565986d45129ed43d3d682'
export const SPEC_EXAMPLES_SHA256 = {
  '01-single-room.json': '123462e089080a763f1d07f545f285691648b45a2dcefaada171df5d1fff9553',
  '02-open-plan-flat.json': '8435ca2f7bbcfa16b40351ecfc138fa6ed1fe4a5950a4b69422b95ddb8688b50',
  '03-two-level-house.json': '57850398384c6449a9307ee187cb34c1d23557a12d012881cf11a7ace52d3aea',
  '04-basic-shed-base.json': '668ee5dbbdf275200d87efbb3ce6081abbad29092152d691a089ec8154975145',
}

export class SpecError extends Error {}

export const lfBytes = (buffer) => Buffer.from(buffer.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
export const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

export async function openSpec(dir) {
  if (!dir) throw new SpecError(`no OFP spec checkout: pass --spec <dir> or set OFP_SPEC (an OpenFloorPlan checkout at ${SPEC_COMMIT} with npm ci run)`)
  const root = resolve(dir)
  let schemaBytes
  try {
    schemaBytes = readFileSync(join(root, SPEC_SCHEMA))
  } catch (e) {
    throw new SpecError(`${root} is not an OFP spec checkout: cannot read ${SPEC_SCHEMA} (${e.code ?? e.message})`)
  }
  const hash = sha256(lfBytes(schemaBytes))
  if (hash !== SPEC_SCHEMA_SHA256) throw new SpecError(`${root} is not OpenFloorPlan at ${SPEC_COMMIT}: its schema's SHA-256 is ${hash}, expected ${SPEC_SCHEMA_SHA256}`)
  for (const [name, expected] of Object.entries(SPEC_EXAMPLES_SHA256)) {
    let bytes
    try {
      bytes = readFileSync(join(root, 'examples', name))
    } catch (e) {
      throw new SpecError(`${root} is not OpenFloorPlan at ${SPEC_COMMIT}: cannot read examples/${name} (${e.code ?? e.message})`)
    }
    const got = sha256(lfBytes(bytes))
    if (got !== expected) throw new SpecError(`${root} is not OpenFloorPlan at ${SPEC_COMMIT}: examples/${name} has SHA-256 ${got}, expected ${expected}`)
  }
  let checks, Ajv2020
  try {
    checks = await import(pathToFileURL(join(root, 'scripts', 'checks.mjs')).href)
    const required = createRequire(join(root, 'package.json'))('ajv/dist/2020.js')
    Ajv2020 = required.default ?? required
  } catch (e) {
    throw new SpecError(`cannot load the OFP checks from ${root} (has npm ci been run there?): ${e.message}`)
  }
  return { dir: root, examples: join(root, 'examples'), checks, Ajv2020 }
}
