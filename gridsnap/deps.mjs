// Finds and verifies the two pinned dependencies, both used by path:
//   the OpenFloorPlan spec checkout (--spec or OFP_SPEC), for its checks and examples;
//   the svg-renderer package folder (--renderer or OFP_RENDERER), for its CLI.
// Each must be a git checkout at its pinned commit with no local changes. This
// proves the checkout, not that the renderer's dist/ was built from it.

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const SPEC_PIN = '3926ec80d669bcca6c58cf85aa697c2566f03022'
export const RENDERER_PIN = '195b11a12bb744055806a8e9fb75ac5ad849a475'

// A check that could not run. Every command exits 2 on it.
export class DidNotRun extends Error {}

// Splits argv into {options, rest}. Options are --name value.
export function parseArgs (argv, names) {
  const options = {}, rest = []
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(.+)$/.exec(argv[i])
    if (m && names.includes(m[1])) {
      if (i + 1 >= argv.length) throw new DidNotRun(`--${m[1]} needs a value`)
      options[m[1]] = argv[++i]
    } else rest.push(argv[i])
  }
  return { options, rest }
}

function location (options, option, env) {
  const v = options[option] ?? process.env[env]
  if (!v) throw new DidNotRun(`set --${option} or ${env}`)
  return resolve(v)
}

function git (dir, args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (e) {
    throw new DidNotRun(`git ${args.join(' ')} failed in ${dir}: ${e.stderr?.trim() || e.message}`)
  }
}

function verify (dir, pin, label, required) {
  if (!existsSync(dir)) throw new DidNotRun(`${label} not found at ${dir}`)
  const head = git(dir, ['rev-parse', 'HEAD'])
  if (head !== pin) throw new DidNotRun(`${label} at ${dir} is at ${head}, not the pinned ${pin}; check out the pin or re-pin in gridsnap/deps.mjs`)
  const status = git(dir, ['status', '--porcelain'])
  if (status) throw new DidNotRun(`${label} at ${dir} has local changes:\n${status}`)
  for (const r of required) if (!existsSync(join(dir, r))) throw new DidNotRun(`${label} at ${dir} has no ${r}`)
  return dir
}

export function specDir (options) {
  return verify(location(options, 'spec', 'OFP_SPEC'), SPEC_PIN, 'OpenFloorPlan spec', ['scripts/checks.mjs', 'examples'])
}

export function rendererDir (options) {
  return verify(location(options, 'renderer', 'OFP_RENDERER'), RENDERER_PIN, 'svg-renderer', ['dist/cli/main.js'])
}

export function rendererCli (dir) {
  return join(dir, 'dist', 'cli', 'main.js')
}

// The spec's checks module: compileSchema, referenceIssues, ringIssues, warnings.
export async function loadChecks (dir) {
  let mod
  try {
    mod = await import(pathToFileURL(join(dir, 'scripts', 'checks.mjs')).href)
  } catch (e) { throw new DidNotRun(`cannot load the spec's checks: ${e.message}`) }
  let compiled
  try { compiled = mod.compileSchema() } catch (e) { throw new DidNotRun(`cannot compile the OFP schema: ${e.message}`) }
  return { ...compiled, referenceIssues: mod.referenceIssues, ringIssues: mod.ringIssues, warnings: mod.warnings }
}
