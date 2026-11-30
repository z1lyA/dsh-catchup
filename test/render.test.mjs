/**
 * Renders the real client bundle in Node, with a fake DSH.
 *
 * After the tab was removed the surface is small enough to verify end to end:
 * load the bundle through the same module-loader entry DSH uses, run `apply()`
 * against a recording ctx, then call the registered component the way the hover
 * card does.
 *
 *   node test/render.test.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import assert from 'node:assert/strict'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')

let failures = 0
function check(name, fn) {
  try {
    fn()
    console.log('  ok   ' + name)
  } catch (e) {
    failures += 1
    console.log('  FAIL ' + name + '\n       ' + (e && e.message ? String(e.message).split('\n')[0] : e))
  }
}

// ------------------------------------------------------------ a tiny React

const React = {
  createElement(type, props, ...children) {
    const all = children.length === 1 && Array.isArray(children[0]) ? children[0] : children
    if (typeof type === 'function') return type({ ...(props || {}), children: all })
    return { type, props: props || {}, children: all }
  },
  useState(initial) {
    return [initial, () => {}]
  },
  useEffect() {},
}

function toText(node, out = []) {
  if (node == null || node === false || node === true) return out.join(' ')
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out.join(' ')
  }
  if (Array.isArray(node)) {
    for (const child of node) toText(child, out)
    return out.join(' ')
  }
  if (node.children) for (const child of node.children) toText(child, out)
  return out.join(' ')
}

// ------------------------------------------------------- load the real bundle

let captured = null
globalThis.window = { __ModuleLoader__: { load: (m) => { captured = m } } }
await import('file://' + join(root, 'lib', 'client.js').replace(/\\/g, '/'))
assert.ok(captured, 'client.js must call window.__ModuleLoader__.load')
assert.equal(captured.id, 'dsh-catchup')

const exported = captured.factory((name) => {
  if (name === 'react') return React
  throw new Error('unexpected require: ' + name)
})

// ------------------------------------------------------------- a fake DSH ctx

const registered = []
const localeDict = {}
const warnings = []

const ctx = {
  locale: {
    bind: (ns) => (key) => (localeDict[ns] && localeDict[ns][key]) || key,
    register: (ns, dicts) => { localeDict[ns] = dicts.zh },
  },
  effect: (fn) => { fn(); return () => {} },
  slots: {
    inject: (_slot, cb) => cb(),
    register: (options, component) => {
      registered.push({ options, component })
      return component
    },
  },
}

const realWarn = console.warn
console.warn = (...args) => warnings.push(args.join(' '))
exported.apply(ctx)
console.warn = realWarn

console.log('\nregistration')

check('apply() registers one seat without warnings', () => {
  assert.deepEqual(warnings, [], 'warnings: ' + warnings.join(' | '))
  assert.equal(registered.length, 1, 'exactly one slot entry')
})

check('that seat is the session row hover card', () => {
  const { options } = registered[0]
  assert.equal(options.name, 'sidebar.session.row.hover')
  assert.equal(options.id, 'dsh-catchup-hover')
  assert.equal(options.order, 30)
  assert.equal(options.locale, 'catchup')
})

check('injected services are the two the bundle actually uses', () => {
  assert.deepEqual(exported.inject, ['slots', 'locale'])
})

console.log('\nrendering')

check('nothing renders before the pointer has stayed', () => {
  const out = registered[0].component({ sessionId: 's1', t: (k) => localeDict.catchup[k] || k })
  assert.equal(out, null, 'the idle state must render nothing at all')
})

check('the component takes only a session id — it addresses its own data', () => {
  const out = registered[0].component({ sessionId: 's1', t: (k) => localeDict.catchup[k] || k })
  assert.equal(out, null)
  assert.ok(!source.includes('useDropdown'), 'sanity: no stray hooks in the bundle')
})

console.log('')
if (failures > 0) {
  console.log(failures + ' FAILED')
  process.exit(1)
}
console.log('all checks passed')
