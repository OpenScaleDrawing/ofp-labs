// Opens the OFP spec checkout this converter checks against: the OFP checks,
// the examples, and the Ajv its checks are built on. Nothing is installed here;
// the checkout brings its own node_modules (README, "Running it").

import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// The spec is pinned to OpenFloorPlan commit 6aa008d, the one the SVG renderer
// uses. A checkout is recognised by its schema's SHA-256, taken with line
// endings made LF, so a Windows checkout or a copy that is not a git checkout
// is recognised too.
export const SPEC_COMMIT = '6aa008d'
export const SPEC_SCHEMA = 'schema/openfloorplan-0.0.1.schema.json'
export const SPEC_SCHEMA_SHA256 = '21ce409336909c65821feef2dc6aff56253a263ee2565986d45129ed43d3d682'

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
