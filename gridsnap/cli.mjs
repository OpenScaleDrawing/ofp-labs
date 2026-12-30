// Converts one file between Gridsnap and OFP.
//
//   node gridsnap/cli.mjs to-ofp [--spec <dir>] <in.gridsnap.json> <out.ofp.json>
//   node gridsnap/cli.mjs to-gridsnap <in.ofp.json> <out.gridsnap.json>
//
// The Gridsnap input may be a saved project file or a template response
// ({template: {doc}}). What the conversion could not carry is printed as
// report lines. to-ofp checks each room outline with OFP's ring rules when the
// spec checkout is given (--spec or OFP_SPEC), and reports that it did not
// otherwise. Exit 0 written, 1 conversion failed, 2 could not run (bad
// arguments, unreadable input, unwritable output).

import { readFileSync, writeFileSync } from 'node:fs'
import { loadChecks, parseArgs, specDir } from './deps.mjs'
import { readGridsnap } from './read-file.mjs'
import { toOfp } from './src/to-ofp.mjs'
import { toGridsnap } from './src/to-gridsnap.mjs'

const USAGE = 'usage: node cli.mjs to-ofp|to-gridsnap [--spec <dir>] <in> <out>'

async function main (argv) {
  let options, rest
  try { ({ options, rest } = parseArgs(argv, ['spec'])) } catch (e) { console.error(e.message); return 2 }
  const [mode, inp, outp] = rest
  if (!['to-ofp', 'to-gridsnap'].includes(mode) || !inp || !outp) { console.error(USAGE); return 2 }
  let src
  try {
    src = mode === 'to-ofp' ? readGridsnap(inp) : JSON.parse(readFileSync(inp, 'utf8'))
  } catch (e) { console.error(`DID NOT RUN: ${e.message}`); return 2 }
  let checks = null
  if (mode === 'to-ofp' && (options.spec || process.env.OFP_SPEC)) {
    try { checks = await loadChecks(specDir(options)) } catch (e) { console.error(`DID NOT RUN: ${e.message}`); return 2 }
  }
  let result
  try {
    result = mode === 'to-ofp' ? toOfp(src, { ringIssues: checks?.ringIssues }) : toGridsnap(src)
    if (mode === 'to-ofp' && !checks) result.report.push('room outlines not checked with OFP ring rules (set --spec or OFP_SPEC)')
  } catch (e) { console.error(`FAILED: ${inp}: ${e.stack}`); return 1 }
  try {
    writeFileSync(outp, JSON.stringify(result.out, null, 2) + '\n')
  } catch (e) { console.error(`DID NOT RUN: ${e.message}`); return 2 }
  console.log(`wrote ${outp}`)
  for (const r of result.report) console.log('  report: ' + r)
  return 0
}

process.exitCode = await main(process.argv.slice(2))
