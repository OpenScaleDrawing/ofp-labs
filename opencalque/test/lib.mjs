// What the test cases share: reading the samples and examples, the spec, and
// assertions that say what differed.

import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { openSpec } from '../bin/spec.mjs'

// Thrown by a case that could not run, as opposed to one that ran and failed.
export class DidNotRun extends Error {}

// Thrown by a case whose input is deliberately not in this repository: a
// private drawing kept beside it. Reported as SKIPPED, with the reason; not a
// failure, so a clean clone passes, and not a pass.
export class Skipped extends Error {}

// Drawings made in OpenCalque to settle readings its examples cannot. They are
// kept out of this repository at their author's wish; OCOFP_DRAWN names the
// folder holding them, and otherwise they are looked for where the
// maintainers' workspace keeps them.
export function drawnSample(name = 'sample1') {
  const dir = process.env.OCOFP_DRAWN ?? fileURLToPath(new URL('../../../../../claude/reference/opencalque/drawn/', import.meta.url))
  const path = join(dir, `${name}.opencalque`)
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    throw new Skipped(`the drawn sample is not here (${path}); set OCOFP_DRAWN to the folder holding it to run this case`)
  }
  return JSON.parse(text)
}

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
export const SAMPLES_DIR = here('../samples/opencalque/')
export const SAMPLE_NAMES = ['apartment', 'house', 'office', 'studio']

export function sample(name) {
  return JSON.parse(readFileSync(join(SAMPLES_DIR, `${name}.opencalque`), 'utf8'))
}

let specPromise
export function spec() {
  specPromise ??= openSpec(process.env.OFP_SPEC)
  return specPromise.catch((e) => {
    throw new DidNotRun(e.message)
  })
}

export async function exampleNames() {
  const { examples } = await spec()
  return readdirSync(examples).filter((f) => f.endsWith('.json')).sort().map((f) => f.replace(/\.json$/, ''))
}

export async function example(name) {
  const { examples } = await spec()
  return JSON.parse(readFileSync(join(examples, `${name}.json`), 'utf8'))
}

export const clone = (value) => structuredClone(value)

export function ok(value, message) {
  if (!value) throw new Error(message)
}

export function equal(actual, expected, message) {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)]
  if (a !== e) throw new Error(`${message}\n  expected ${e}\n  got      ${a}`)
}

export function near(actual, expected, tolerance, message) {
  if (!(Math.abs(actual - expected) <= tolerance)) throw new Error(`${message}: expected ${expected} ± ${tolerance}, got ${actual}`)
}

export function nearPoint(actual, expected, tolerance, message) {
  ok(Array.isArray(actual) && actual.length === 2, `${message}: not a point: ${JSON.stringify(actual)}`)
  if (!(Math.hypot(actual[0] - expected[0], actual[1] - expected[1]) <= tolerance)) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)} ± ${tolerance}, got ${JSON.stringify(actual)}`)
  }
}
