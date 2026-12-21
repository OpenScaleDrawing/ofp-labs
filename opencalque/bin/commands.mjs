// The commands of bin/ocofp.mjs. Everything that reads or writes files, or
// runs the renderer, is here; src/ does neither.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkOfp, checkOpenCalque } from '../src/checks.mjs'
import { Refused as RefusedOfp, serialiseOfp, toOfp } from '../src/to-ofp.mjs'
import { Refused as RefusedOpenCalque, assemble, docIdFromHash, serialiseOpenCalque, toOpenCalque } from '../src/to-opencalque.mjs'
import { SPEC_COMMIT, lfBytes, sha256 } from './spec.mjs'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const SAMPLES = join(ROOT, 'samples', 'opencalque')
const OUTREACH = join(ROOT, 'outreach')
const EXPECTED_INPUTS = 4
// OFP examples converted by the tests but not shown: 04 holds only the
// drawing layer, so it says nothing about floor plans in OpenCalque.
const TEST_ONLY_EXAMPLES = ['04-basic-shed-base']

class DidNotRun extends Error {}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`
const lossText = (losses) => (losses.length ? `${losses.join('\n')}\n` : 'Nothing was lost.\n')

function readJson(path) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (e) {
    throw new DidNotRun(`cannot read ${path}: ${e.code ?? e.message}`)
  }
  try {
    return JSON.parse(text)
  } catch (e) {
    throw new DidNotRun(`${path} is not JSON: ${e.message}`)
  }
}

// A document id that is the same on every run for the same input file name.
const documentId = (inputPath) => docIdFromHash(sha256(Buffer.from(basename(inputPath), 'utf8')))

function convertToOfp(path) {
  const { ofp, losses } = toOfp(readJson(path))
  return { text: serialiseOfp(ofp), ofp, losses }
}

function convertToOpenCalque(path) {
  const lists = toOpenCalque(readJson(path))
  const doc = assemble(lists, documentId(path))
  return { text: serialiseOpenCalque(doc), doc, losses: lists.losses }
}

function report(label, { ok, errors, warnings = [] }) {
  for (const w of warnings) console.error(`${label}: warning: ${w}`)
  for (const e of errors) console.error(`${label}: ${e}`)
  console.error(`${label}: check ${ok ? 'passed' : 'FAILED'}`)
  return ok
}

function single(args, convert, defaultOut, check, spec) {
  const input = args._[0]
  if (!input) {
    console.error('no input file')
    return 2
  }
  let result
  try {
    result = convert(input)
  } catch (e) {
    if (e instanceof DidNotRun || e instanceof RefusedOfp || e instanceof RefusedOpenCalque) {
      console.error(e.message)
      return 2
    }
    throw e
  }
  const out = args.o ?? defaultOut(input)
  writeFileSync(out, result.text)
  for (const loss of result.losses) console.error(`lost: ${loss}`)
  console.error(`written: ${out}`)
  return report(basename(out), check(result, spec)) ? 0 : 1
}

export function toOfpCommand(args, spec) {
  return single(args, convertToOfp, (i) => i.replace(/\.opencalque$/i, '') + '.ofp.json', (r, s) => checkOfp(r.ofp, s), spec)
}

export function toOpenCalqueCommand(args, spec) {
  return single(args, convertToOpenCalque, (i) => i.replace(/\.(ofp\.)?json$/i, '') + '.opencalque', (r, s) => checkOpenCalque(r.doc, s), spec)
}

// The inputs of the outreach files: OpenCalque's four examples, and OFP's four.
function outreachInputs(spec) {
  const samples = readdirSync(SAMPLES).filter((f) => f.endsWith('.opencalque')).sort()
  const examples = readdirSync(spec.examples).filter((f) => f.endsWith('.json')).sort()
  if (samples.length !== EXPECTED_INPUTS || examples.length !== EXPECTED_INPUTS) {
    throw new DidNotRun(`expected ${EXPECTED_INPUTS} OpenCalque samples and ${EXPECTED_INPUTS} OFP examples, found ${samples.length} and ${examples.length}`)
  }
  const shown = examples.filter((f) => !TEST_ONLY_EXAMPLES.includes(f.replace(/\.json$/, '')))
  if (shown.length !== EXPECTED_INPUTS - TEST_ONLY_EXAMPLES.length) throw new DidNotRun(`the test-only examples (${TEST_ONLY_EXAMPLES.join(', ')}) are not all among OFP's examples`)
  return {
    samples: samples.map((f) => ({ name: f.replace(/\.opencalque$/, ''), path: join(SAMPLES, f) })),
    examples: shown.map((f) => ({ name: f.replace(/\.json$/, ''), path: join(spec.examples, f) })),
  }
}

// Every file the outreach command writes, except the renders, made in memory:
// path under outreach/ → text. Also the eight checks, and what each SVG draws.
function outreachFiles(spec) {
  const { samples, examples } = outreachInputs(spec)
  const files = new Map()
  const checks = []
  const drawings = []
  for (const s of samples) {
    const r = convertToOfp(s.path)
    const ofpPath = `from-opencalque/${s.name}.ofp.json`
    files.set(ofpPath, r.text)
    files.set(`from-opencalque/${s.name}.losses.txt`, lossText(r.losses))
    checks.push([ofpPath, checkOfp(r.ofp, spec)])
    drawings.push({ svg: `from-opencalque/${s.name}.svg`, drawn: ofpPath, bytes: Buffer.from(r.text, 'utf8'), file: join(OUTREACH, ofpPath) })
  }
  for (const e of examples) {
    const r = convertToOpenCalque(e.path)
    const ocPath = `from-ofp/${e.name}.opencalque`
    files.set(ocPath, r.text)
    files.set(`from-ofp/${e.name}.losses.txt`, lossText(r.losses))
    checks.push([ocPath, checkOpenCalque(r.doc, spec)])
    drawings.push({ svg: `from-ofp/${e.name}.ofp.svg`, drawn: `OpenFloorPlan ${SPEC_COMMIT}: examples/${e.name}.json`, bytes: lfBytes(readFileSync(e.path)), file: e.path })
  }
  return { files, checks, drawings }
}

export function outreachCommand(args, spec) {
  try {
    return args.check ? outreachCheck(spec) : outreachWrite(args, spec)
  } catch (e) {
    if (e instanceof DidNotRun) {
      console.error(`did not run: ${e.message}`)
      return 2
    }
    throw e
  }
}

function outreachWrite(args, spec) {
  const { files, checks, drawings } = outreachFiles(spec)
  for (const dir of ['from-opencalque', 'from-ofp']) mkdirSync(join(OUTREACH, dir), { recursive: true })
  for (const [path, text] of files) writeFileSync(join(OUTREACH, path), text)
  console.error(`written: ${files.size} files in outreach/`)
  let passed = 0
  for (const [path, result] of checks) if (report(path, result)) passed++
  console.error(`${passed} of ${checks.length} checks passed`)
  const checked = passed === checks.length

  const renders = render(args.renderer, drawings)
  if (!renders) {
    console.error('the renders did not run: SVGs, .render.txt files and renders.json are unchanged')
    return 2
  }
  writeFileSync(join(OUTREACH, 'renders.json'), json(renders))
  console.error(`rendered: ${renders.length} SVGs`)
  return checked ? 0 : 1
}

// Draws each OFP file with the SVG renderer, keeping what it reported beside
// each SVG. Null if the renders did not run: no renderer, one whose commit
// cannot be told, or a render that failed.
function render(renderer, drawings) {
  if (!renderer) {
    console.error('no renderer: pass --renderer <main.js> or set OFP_RENDERER')
    return null
  }
  const main = resolve(renderer)
  if (!existsSync(main)) {
    console.error(`no renderer at ${main}`)
    return null
  }
  const git = spawnSync('git', ['-C', dirname(main), 'rev-parse', 'HEAD'], { encoding: 'utf8' })
  const commit = git.status === 0 ? git.stdout.trim() : null
  if (!commit) {
    console.error(`cannot tell the renderer's commit (git rev-parse in ${dirname(main)} failed)`)
    return null
  }
  const entries = []
  for (const d of drawings) {
    const svg = join(OUTREACH, d.svg)
    // Run where the drawn file is, by its name, so that nothing the renderer
    // prints holds a path of this machine.
    const run = spawnSync(process.execPath, [main, basename(d.file), '-o', svg], { cwd: dirname(d.file), encoding: 'utf8' })
    const said = (run.stderr ?? '').replace(/\r\n/g, '\n')
    if (said) process.stderr.write(said.split('\n').filter(Boolean).map((l) => `${d.svg}: ${l}\n`).join(''))
    if (run.status !== 0) {
      console.error(`${d.svg}: the renderer exited ${run.status}`)
      return null
    }
    writeFileSync(svg.replace(/\.svg$/, '.render.txt'), said || 'The renderer reported nothing.\n')
    entries.push({ svg: d.svg, svgSha256: sha256(readFileSync(svg)), drawn: d.drawn, sha256: sha256(d.bytes), renderer: commit, reported: said.trim().length > 0 })
  }
  return entries
}

// Writes nothing: regenerates every file in memory and compares it with the
// committed one, byte for byte; checks each committed SVG is the one
// renders.json records, and was drawn from the OFP file now beside it. `dir`
// is the outreach folder to check, for the tests.
export function outreachCheck(spec, dir = OUTREACH) {
  const { files, checks, drawings } = outreachFiles(spec)
  let problems = 0
  const problem = (message) => {
    console.error(message)
    problems++
  }
  for (const [path, text] of files) {
    const committed = join(dir, path)
    if (!existsSync(committed)) problem(`${path}: missing`)
    else if (!readFileSync(committed).equals(Buffer.from(text, 'utf8'))) problem(`${path}: differs from what the converter writes now`)
  }
  for (const [path, result] of checks) if (!result.ok) problem(`${path}: its check fails: ${result.errors.join('; ')}`)
  const rendersPath = join(dir, 'renders.json')
  const renders = existsSync(rendersPath) ? JSON.parse(readFileSync(rendersPath, 'utf8')) : []
  if (renders.length !== drawings.length) problem(`renders.json: ${renders.length} entries, expected ${drawings.length}`)
  for (const d of drawings) {
    const entry = renders.find((r) => r.svg === d.svg)
    if (!entry) problem(`${d.svg}: not in renders.json`)
    else if (entry.sha256 !== sha256(d.bytes)) problem(`${d.svg}: drawn from another version of ${d.drawn}`)
    if (!existsSync(join(dir, d.svg))) problem(`${d.svg}: missing`)
    else if (entry && entry.svgSha256 !== sha256(readFileSync(join(dir, d.svg)))) problem(`${d.svg}: not the SVG renders.json records`)
    if (!existsSync(join(dir, d.svg.replace(/\.svg$/, '.render.txt')))) problem(`${d.svg.replace(/\.svg$/, '.render.txt')}: missing`)
  }
  const compared = files.size + drawings.length
  console.error(problems ? `${problems} problem(s) in outreach/` : `outreach/ is as the converter writes it: ${files.size} files compared, ${drawings.length} SVGs matched to what they draw and to their recorded hashes`)
  if (compared === 0) return 2
  return problems ? 1 : 0
}
