#!/usr/bin/env node
// Command line: converts between OpenCalque drawings and OFP files, and
// regenerates the outreach files. See README.md.
//
//   ocofp to-ofp <in.opencalque> [-o out.ofp.json] [--spec <dir>]
//   ocofp to-opencalque <in.ofp.json> [-o out.opencalque] [--spec <dir>]
//   ocofp outreach [--spec <dir>] [--renderer <main.js>] [--check]
//
// Exit codes: 0 written and valid; 1 written but its check failed (outreach:
// a check or a comparison failed); 2 refused or did not run: the input is
// unreadable or refused, the spec checkout is missing or not the pinned one,
// or (outreach) the renders did not run.

import { openSpec, SpecError } from './spec.mjs'

const USAGE = `usage:
  ocofp to-ofp <in.opencalque> [-o out.ofp.json] [--spec <dir>]
  ocofp to-opencalque <in.ofp.json> [-o out.opencalque] [--spec <dir>]
  ocofp outreach [--spec <dir>] [--renderer <main.js>] [--check]
The spec checkout may also be given as OFP_SPEC, the renderer as OFP_RENDERER.`

function parse(argv) {
  const args = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-o' || a === '--spec' || a === '--renderer') {
      if (i + 1 >= argv.length) throw new UsageError(`${a} needs a value`)
      args[a.replace(/^-+/, '')] = argv[++i]
    } else if (a === '--check') args.check = true
    else if (a.startsWith('-')) throw new UsageError(`unknown option ${a}`)
    else args._.push(a)
  }
  return args
}

class UsageError extends Error {}

async function main(argv) {
  const args = parse(argv)
  const command = args._.shift()
  if (!['to-ofp', 'to-opencalque', 'outreach'].includes(command)) throw new UsageError(command ? `unknown command ${command}` : 'no command')
  const spec = await openSpec(args.spec ?? process.env.OFP_SPEC)
  const commands = await import('./commands.mjs')
  if (command === 'to-ofp') return commands.toOfpCommand(args, spec)
  if (command === 'to-opencalque') return commands.toOpenCalqueCommand(args, spec)
  return commands.outreachCommand({ ...args, renderer: args.renderer ?? process.env.OFP_RENDERER }, spec)
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (e) {
  if (e instanceof UsageError) {
    console.error(`${e.message}\n${USAGE}`)
    process.exitCode = 2
  } else if (e instanceof SpecError) {
    console.error(`did not run: ${e.message}`)
    process.exitCode = 2
  } else {
    console.error(e.stack ?? String(e))
    process.exitCode = 2
  }
}
