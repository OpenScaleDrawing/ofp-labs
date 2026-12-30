// The two conversions as another program calls them, a web page included:
// parsed JSON in, and { ofp | gridsnap, entries, complete, warnings } out.
// Nothing here or in the modules it imports needs Node.
//
// complete is false both ways: the README lists what is lost without an entry.

import { NEWEST_VERSION, Refused, planOf } from './read-gridsnap.mjs'
import { toOfp } from './to-ofp.mjs'
import { toGridsnap } from './to-gridsnap.mjs'

export { Refused }

// As it will be read back: without the keys that hold undefined.
const asJson = v => JSON.parse(JSON.stringify(v))

// Throws Refused when the file is not a Gridsnap plan. ringIssues is OFP's own ring
// check; with it, an outline that would fail the check is left off its room.
export function gridsnapToOfp (json, { ringIssues } = {}) {
  const plan = planOf(json)
  const { out, entries } = toOfp(plan, { ringIssues })
  const warnings = plan.version > NEWEST_VERSION ? [{ kind: 'newer-format', version: plan.version, known: NEWEST_VERSION }] : []
  return { ofp: asJson(out), entries, complete: false, warnings }
}

export function ofpToGridsnap (ofp) {
  const { out, entries } = toGridsnap(ofp)
  return { gridsnap: asJson(out), entries, complete: false, warnings: [] }
}

export const serialise = doc => JSON.stringify(doc, null, 2) + '\n'
