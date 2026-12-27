// Checks of what the converter writes, both ways.
//
// checkOfp runs the OFP spec's own checks. checkOpenCalque runs three layers,
// ported from OpenCalque 2.30.0 (MIT, see THIRD-PARTY-NOTICES.md): its published
// schema, the structural rules of its `checkIntegrity`, and the parameters of
// each object against its kind. They are partial copies of OpenCalque's reader:
// they cannot see how a drawing looks, nor what else OpenCalque would repair as
// it opens a file. Only opening the file in OpenCalque shows that.
//
// Both take a spec handle from bin/spec.mjs, which brings the Ajv they run on.
// Both return { ok, errors }; checkOfp also returns the spec's warnings.

import { generateKeyBetween } from '../vendor/fractional-indexing/index.js'
import openCalqueSchema from '../vendor/opencalque/document.schema.json' with { type: 'json' }
import { KINDS } from './tables.mjs'

export function checkOfp(doc, spec) {
  const { validate } = spec.checks.compileSchema()
  const errors = []
  if (!validate(doc)) for (const e of validate.errors) errors.push(`schema: ${e.instancePath || '/'} ${e.message}${e.params?.additionalProperty ? ` (${e.params.additionalProperty})` : ''}`)
  for (const i of spec.checks.referenceIssues(doc)) errors.push(`${i.issue}: ${i.detail}`)
  for (const i of spec.checks.ringIssues(doc)) errors.push(`${i.issue}: ${i.detail}`)
  return { ok: errors.length === 0, errors, warnings: spec.checks.warnings(doc) }
}

const validators = new WeakMap()

function openCalqueValidator(Ajv2020) {
  let validate = validators.get(Ajv2020)
  if (!validate) {
    validate = new Ajv2020({ strict: true, allErrors: true }).compile(openCalqueSchema)
    validators.set(Ajv2020, validate)
  }
  return validate
}

export function checkOpenCalque(doc, spec) {
  const validate = openCalqueValidator(spec.Ajv2020)
  const errors = []
  if (!validate(doc)) {
    // Every node is one of 30-odd shapes, so one bad node gives an error for each
    // shape it is not: only the shape its `type` names is worth reporting.
    for (const e of validate.errors) {
      const node = /^\/nodes\/([^/]+)/.exec(e.instancePath)?.[1]
      if (node && !relevantToNode(e, doc.nodes?.[decodeURIComponent(node)])) continue
      errors.push(`schema: ${e.instancePath || '/'} ${e.message}${e.params?.additionalProperty ? ` (${e.params.additionalProperty})` : ''}`)
    }
    if (errors.length === 0) errors.push('schema: a node matches none of the node types')
  }
  if (isPlain(doc) && isPlain(doc.nodes) && isPlain(doc.layers)) {
    errors.push(...integrityIssues(doc).map((p) => `integrity: ${p}`))
    errors.push(...propIssues(doc).map((p) => `props: ${p}`))
  }
  return { ok: errors.length === 0, errors }
}

function relevantToNode(error, node) {
  if (!isPlain(node)) return true
  const variant = /\/oneOf\/(\d+)\//.exec(error.schemaPath)?.[1]
  if (variant === undefined) return error.keyword !== 'oneOf'
  const branch = openCalqueSchema.properties.nodes.additionalProperties.oneOf[Number(variant)]
  return branch?.properties?.type?.const === node.type
}

const isPlain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

// The same test as OpenCalque's `isOrderKey`: a key of the fractional-indexing
// package, which can have keys put before and after it.
export function isOrderKey(key) {
  if (typeof key !== 'string' || !/^[A-Za-z][0-9A-Za-z]*$/.test(key)) return false
  try {
    generateKeyBetween(key, null)
    return true
  } catch {
    return false
  }
}

const isContainer = (node) => node.type === 'page' || node.type === 'component'
const isPlanRoot = (node) => isContainer(node) || node.type === 'level'
const holdsChildren = (node) => isPlanRoot(node) || ['group', 'elevation', 'planview', 'mosaic'].includes(node.type)
const isPlan = (node) => !!node && (node.type === 'page' || node.type === 'level')
const linkable = (node) => !!node && !['page', 'component', 'group', 'link'].includes(node.type)

function rootOf(doc, id) {
  let node = id === null ? undefined : doc.nodes[id]
  for (let hops = 0; node && !isPlanRoot(node) && hops < 1000; hops++) node = node.parent === null ? undefined : doc.nodes[node.parent]
  return node && isPlanRoot(node) ? node : undefined
}

function componentUses(doc, from, target, seen = new Set()) {
  if (from === target) return true
  if (seen.has(from)) return false
  seen.add(from)
  for (const node of Object.values(doc.nodes)) {
    if (node.type === 'instance' && rootOf(doc, node.parent)?.id === from && componentUses(doc, node.component, target, seen)) return true
  }
  return false
}

// Structural problems the schema cannot express: every rule of OpenCalque's
// `checkIntegrity`, plus the rule of its levels that a page holding levels
// holds nothing else.
export function integrityIssues(doc) {
  const problems = []
  for (const [key, layer] of Object.entries(doc.layers)) {
    if (layer.id !== key) problems.push(`Layer key "${key}" does not match its id "${layer.id}"`)
    if (!isOrderKey(layer.order)) problems.push(`Layer ${key}: "${layer.order}" is not an order key`)
  }
  for (const map of ['colors', 'dimensionStyles', 'materials', 'assets']) {
    for (const [key, entry] of Object.entries(doc[map] ?? {})) if (entry?.id !== key) problems.push(`${map} key "${key}" does not match its id "${entry?.id}"`)
  }
  if (Object.keys(doc.layers).length === 0) problems.push('Document has no layer')
  if (!Object.values(doc.nodes).some((n) => n.type === 'page')) problems.push('Document has no page')
  for (const [key, node] of Object.entries(doc.nodes)) {
    if (node.id !== key) problems.push(`Node key "${key}" does not match its id "${node.id}"`)
    if (!isOrderKey(node.order)) problems.push(`Node ${key}: "${node.order}" is not an order key`)
    if (node.layer !== undefined && !doc.layers[node.layer]) problems.push(`Node ${key}: unknown layer "${node.layer}"`)
    if ((node.type === 'wall' || node.type === 'parametric' || node.type === 'room') && node.material !== undefined && !doc.materials?.[node.material]) problems.push(`Node ${key}: unknown material "${node.material}"`)
    if (node.type === 'dimension' && node.dimensionStyle !== undefined && !doc.dimensionStyles?.[node.dimensionStyle]) problems.push(`Node ${key}: unknown dimension style "${node.dimensionStyle}"`)
    if (isContainer(node)) {
      if (node.parent !== null) problems.push(`Node ${key}: a ${node.type} cannot have a parent`)
      continue
    }
    const parent = node.parent === null ? undefined : doc.nodes[node.parent]
    if (!parent || !holdsChildren(parent)) problems.push(`Node ${key}: parent must be an existing page, component or group`)
    else if (!rootOf(doc, node.parent)) problems.push(`Node ${key}: is not inside any page or component`)
    if (node.layer !== undefined && rootOf(doc, node.parent)?.type === 'component') problems.push(`Node ${key}: is inside a component and has a layer`)
    if (node.type === 'instance' && node.style !== undefined) problems.push(`Node ${key}: an instance has a style`)
    if (node.type === 'image' && !doc.assets?.[node.asset]) problems.push(`Node ${key}: unknown asset "${node.asset}"`)
    if (node.type === 'camera' && node.picture !== undefined && !doc.assets?.[node.picture]) problems.push(`Node ${key}: unknown asset "${node.picture}"`)
    if ((node.type === 'elevation' || node.type === 'camera') && node.page !== undefined && !isPlan(doc.nodes[node.page])) problems.push(`Node ${key}: looks at "${node.page}", which is not a page or a level`)
    if (node.type === 'level' && parent && parent.type !== 'page') problems.push(`Node ${key}: a level inside a ${parent.type}, not on a page`)
    if (node.type === 'link' && (node.from === node.to || !linkable(doc.nodes[node.from]) || !linkable(doc.nodes[node.to]))) problems.push(`Node ${key}: a link that does not join two objects ("${node.from}", "${node.to}")`)
    if (node.type === 'instance' && node.of !== undefined && (node.of === node.id || !linkable(doc.nodes[node.of]))) problems.push(`Node ${key}: a tag of no object of the drawing ("${node.of}")`)
    if (node.type === 'instance') {
      const component = doc.nodes[node.component]
      if (component?.type !== 'component') problems.push(`Node ${key}: unknown component "${node.component}"`)
      else if (rootOf(doc, node.parent)?.type === 'component' && componentUses(doc, node.component, rootOf(doc, node.parent).id)) problems.push(`Node ${key}: a component contains itself`)
    }
  }
  const pagesWithLevels = new Set(Object.values(doc.nodes).filter((n) => n.type === 'level').map((n) => n.parent))
  for (const [key, node] of Object.entries(doc.nodes)) {
    if (node.type !== 'level' && pagesWithLevels.has(node.parent) && doc.nodes[node.parent]?.type === 'page') problems.push(`Node ${key}: on page "${node.parent}", which holds levels and so holds only its levels`)
  }
  return problems
}

// What OpenCalque's `resolveParams` would silently replace with a default: a
// prop its kind does not define, one of another type than its default, or one
// not among its options. A kind the table does not know is drawn as a
// placeholder, so it is an error too.
export function propIssues(doc) {
  const problems = []
  for (const [key, node] of Object.entries(doc.nodes)) {
    if (node.type !== 'parametric') continue
    const kind = KINDS[node.kind]
    if (!kind) {
      problems.push(`Node ${key}: unknown kind "${node.kind}"`)
      continue
    }
    for (const [prop, value] of Object.entries(node.props ?? {})) {
      const param = kind.params.find((p) => p.key === prop)
      if (!param) problems.push(`Node ${key}: ${node.kind} has no parameter "${prop}"`)
      else if (param.type === 'list' ? !Array.isArray(value) : typeof value !== typeof param.default) problems.push(`Node ${key}: ${node.kind} "${prop}" is ${JSON.stringify(value)}, not a ${param.type}`)
      else if (param.options && !param.options.includes(value)) problems.push(`Node ${key}: ${node.kind} "${prop}" is ${JSON.stringify(value)}, not one of ${param.options.map((o) => JSON.stringify(o)).join(', ')}`)
    }
  }
  return problems
}
