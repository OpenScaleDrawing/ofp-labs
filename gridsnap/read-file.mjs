// Reads a Gridsnap file from disk.

import { readFileSync } from 'node:fs'
import { planOf } from './src/read-gridsnap.mjs'

export function readGridsnap (path) {
  try { return planOf(JSON.parse(readFileSync(path, 'utf8'))) } catch (e) { throw new Error(`${path}: ${e.message}`) }
}
