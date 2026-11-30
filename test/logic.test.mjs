/**
 * Node-only verification for dsh-catchup.
 *
 * The plugin runs in DSH's browser module loader, so there is no bundler and no
 * test runner here. This file lifts the `// #region logic` block out of
 * lib/client.js and exercises the real shipped code, then checks the parts that
 * fail silently in a browser: dictionary coverage and registration wiring.
 *
 *   node test/logic.test.mjs
 */
import { readFileSync, existsSync } from 'node:fs'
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
    console.log('  FAIL ' + name + '\n       ' + (e && e.message ? e.message.split('\n')[0] : e))
  }
}

// ---------------------------------------------------------------- load helpers

const region = source.match(/\/\/ #region logic([\s\S]*?)\/\/ #endregion logic/)
assert.ok(region, 'lib/client.js must keep its // #region logic block')
const api = new Function(region[1] + '\nreturn { decodeDigest, tidySentence }')()
const { decodeDigest, tidySentence } = api

console.log('\nthe host\'s answer')

check('decodeDigest() keeps the three sentences', () => {
  const card = decodeDigest({ card: { what: '做插件', doing: '改悬浮窗', state: '卡在宽度' } })
  assert.deepEqual(card, { what: '做插件', doing: '改悬浮窗', state: '卡在宽度' })
})

check('decodeDigest() refuses anything that is not a complete card', () => {
  assert.equal(decodeDigest(null), null)
  assert.equal(decodeDigest(undefined), null)
  assert.equal(decodeDigest({}), null, 'no card at all')
  assert.equal(decodeDigest({ card: null }), null)
  assert.equal(decodeDigest({ card: { what: 'a', doing: 'b' } }), null, 'a missing part is not a card')
  assert.equal(decodeDigest({ card: { what: 'a', doing: 'b', state: '  ' } }), null, 'blank is not content')
  assert.equal(decodeDigest({ intro: 'x', now: 'y' }), null, 'the old shape must not pass')
})

check('tidySentence() never doubles a full stop', () => {
  assert.equal(tidySentence('做并表。'), '做并表。')
  assert.equal(tidySentence('做并表'), '做并表。')
  assert.equal(tidySentence('  做 并 表  '), '做 并 表。')
  assert.equal(tidySentence('好了吗？'), '好了吗？')
  assert.equal(tidySentence(''), '')
  assert.equal(tidySentence(undefined), '')
})

console.log('\ndictionaries')

const dicts = {}
for (const lang of ['ZH', 'EN']) {
  const start = source.indexOf('const ' + lang + ' = {')
  assert.ok(start > -1, lang + ' dictionary must exist')
  const end = source.indexOf('\n    }', start)
  const block = source.slice(start, end)
  dicts[lang] = new Set([...block.matchAll(/^\s{6}([A-Za-z][A-Za-z0-9]*):/gm)].map((m) => m[1]))
}

check('ZH and EN define the same keys', () => {
  assert.deepEqual([...dicts.EN].sort(), [...dicts.ZH].sort())
})

check('every t() key used in the code exists in both dictionaries', () => {
  const used = new Set([...source.matchAll(/\bt\('([A-Za-z][A-Za-z0-9]*)'\)/g)].map((m) => m[1]))
  assert.deepEqual([...used].filter((k) => !dicts.ZH.has(k)), [], 'missing in ZH')
  assert.deepEqual([...used].filter((k) => !dicts.EN.has(k)), [], 'missing in EN')
})

console.log('\nwiring')

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

check('package name is dsh-catchup', () => {
  assert.equal(pkg.name, 'dsh-catchup')
})

check('every declared export resolves to a real file', () => {
  for (const [key, target] of Object.entries(pkg.exports)) {
    if (key.includes('*')) {
      const dir = target.replace('/' + target.split('/').pop(), '')
      assert.ok(existsSync(join(root, dir)), 'glob export dir missing: ' + dir)
      continue
    }
    assert.ok(existsSync(join(root, target)), 'missing export ' + key + ' -> ' + target)
  }
})

check('loader id equals the package name', () => {
  assert.ok(source.includes("id: 'dsh-catchup'"), 'module loader id must match the package name')
})

check('registers exactly one seat: the row hover card', () => {
  const names = [...source.matchAll(/name: '([a-z.]+)'/g)].map((m) => m[1])
  assert.deepEqual([...new Set(names)], ['sidebar.session.row.hover'])
  assert.ok(source.includes("const ID = 'dsh-catchup-hover'"), 'the entry id must be stable')
  assert.ok(source.includes('ctx.slots.inject'), 'must be injected so unloading removes it')
})

check('no tab, no header button, no second surface', () => {
  for (const gone of ['sidebarRightTabs', 'sidebar.right.pane.tab', 'conversation.session.header.utilities', 'sidebarRight']) {
    assert.equal(source.includes(gone), false, 'the tab half must be gone: ' + gone)
  }
})

check('only the digest route is called, and never a model from the browser', () => {
  for (const forbidden of ['ctx.llm', 'session/projections', 'refreshProjections', 'remote.', 'XMLHttpRequest']) {
    assert.equal(source.includes(forbidden), false, 'found ' + forbidden)
  }
  const calls = [...source.matchAll(/\bfetch\(([^)]*)/g)].map((m) => m[1])
  assert.equal(calls.length, 1, 'one request, from the hover card')
  assert.ok(calls[0].includes('api/session-digest'), calls[0])
})

check('the card is silent until the pointer stays, then gives up after 8s', () => {
  assert.ok(source.includes('const DWELL_MS = 300'), 'a 300ms dwell before reading')
  assert.ok(source.includes('const GIVE_UP_MS = 8000'), 'and an 8s ceiling')
  assert.ok(source.includes("if (phase === 'idle') return null"), 'nothing renders before that')
})

check('cordis.patch.yml is YAML, not JavaScript', () => {
  const yaml = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  const badComment = yaml.split(/\r?\n/).find((line) => /^\s*\/\//.test(line))
  assert.equal(badComment, undefined, 'use # for YAML comments, found: ' + badComment)
  assert.ok(/^- insert:/m.test(yaml), 'patch must start an insert list')
  assert.ok(/^\s+name: dsh-catchup$/m.test(yaml), 'patch must name the package')
})

console.log('\nstyles')

check('every class the markup uses has a rule, and no rule is orphaned', () => {
  const cssBlock = source.match(/const CSS = \[([\s\S]*?)\]\.join\(''\)/)
  assert.ok(cssBlock, 'client.js must keep its CSS array')
  const css = cssBlock[1]
  const styled = new Set([...css.matchAll(/\.(cu-[a-z][\w-]*)/g)].map((m) => m[1]))
  const rest = source.replace(cssBlock[0], '')
  const used = new Set([...rest.matchAll(/\b(cu-[a-z][\w-]*)\b/g)].map((m) => m[1]))
  assert.deepEqual([...used].filter((c) => !styled.has(c)), [], 'classes used but never styled')
  assert.deepEqual([...styled].filter((c) => !used.has(c)), [], 'styled but never used')
})

check('the stylesheet is prefix-scoped, not global', () => {
  const cssBlock = source.match(/const CSS = \[([\s\S]*?)\]\.join\(''\)/)[1]
  const cssText = [...cssBlock.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]).join('\n')
  assert.ok(cssText.includes('.dsh-catchup'), 'root rule must hang off .dsh-catchup')
  for (const chunk of cssText.split('}')) {
    if (!chunk.includes('{')) continue
    const selector = chunk.split('{')[0].trim()
    if (selector === '') continue
    // Keyframes are global by nature; require the name to carry our prefix instead.
    if (selector.startsWith('@keyframes')) {
      assert.ok(selector.includes('dsh-catchup-'), 'keyframes must be prefixed: ' + selector)
      continue
    }
    assert.ok(selector.startsWith('.dsh-catchup'), 'unscoped rule would leak into the host UI: ' + selector.slice(0, 60))
  }
})

console.log('')
if (failures > 0) {
  console.log(failures + ' FAILED')
  process.exit(1)
}
console.log('all checks passed')
