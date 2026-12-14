import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {test} from 'node:test'
import {
  analyzeFeatures,
  checkBaseSupportFloor,
  isRemovedAtFloor,
  lookup,
  measuredCompats,
  runtimeAdded,
} from './analyze-features.js'

const features = createRequire(import.meta.url)('./features.json')

const targets = new Map([['firefox', ['126']]])
const compat = firefox => ({support: {firefox}})
const removed = {version_added: '50', version_removed: '60'}

const withBrowserslist = (query, fn) => {
  const previous = process.env.BROWSERSLIST
  process.env.BROWSERSLIST = query
  try {
    return fn()
  } finally {
    if (previous === undefined) delete process.env.BROWSERSLIST
    else process.env.BROWSERSLIST = previous
  }
}

test('runtimeAdded extends back across a contiguous partial implementation', () => {
  const statements = [
    {version_added: '124'},
    {version_added: '103', version_removed: '124', partial_implementation: true},
  ]
  assert.equal(runtimeAdded(compat(statements), 'firefox'), '103')
  assert.equal(runtimeAdded(compat(statements), 'firefox', '125'), '103')
})

test('runtimeAdded does not extend across a removal gap', () => {
  const statements = [{version_added: '120'}, removed]
  assert.equal(runtimeAdded(compat(statements), 'firefox'), '120')
  assert.equal(runtimeAdded(compat(statements), 'firefox', '125'), '120')
})

test('runtimeAdded ignores flagged, prefixed and preview statements', () => {
  const statements = [
    {version_added: '130'},
    {version_added: '100', flags: [{type: 'preference', name: 'x'}]},
    {version_added: '90', prefix: 'webkit'},
    {version_added: 'preview'},
  ]
  assert.equal(runtimeAdded(compat(statements), 'firefox'), '130')
})

test('runtimeAdded is undefined for a permanently removed implementation', () => {
  assert.equal(runtimeAdded(compat([removed]), 'firefox'), undefined)
})

test('AbortSignal.timeout partial implementation keeps the Chrome runtime floor at 103', () => {
  assert.equal(runtimeAdded(lookup('api.AbortSignal.timeout_static'), 'chrome'), '103')
})

test('the current target has no errors', () => {
  assert.deepEqual(analyzeFeatures().errors, [])
})

test('a multi-key native entry measures the key of its global property', () => {
  const bcd = ['api.AbortSignal.timeout_static', 'api.AbortSignal.any_static']
  const [compatForTimeout] = measuredCompats({bcd, global: ['AbortSignal', 'timeout']})
  assert.equal(compatForTimeout, lookup(bcd[0]))
  assert.equal(measuredCompats({bcd, global: ['AbortSignal', 'timeout']}).length, 1)
  assert.equal(measuredCompats({bcd, global: ['AbortSignal', 'missing']}).length, 2)
  assert.equal(measuredCompats({bcd}).length, 2)
})

test('a shared property name measures only the key of its owner', () => {
  const bcd = ['api.Request.bytes', 'api.Response.bytes', 'api.Blob.bytes']
  assert.deepEqual(measuredCompats({bcd, global: ['Blob.prototype', 'bytes']}), [lookup('api.Blob.bytes')])
  assert.deepEqual(measuredCompats({bcd, global: ['Response.prototype', 'bytes']}), [lookup('api.Response.bytes')])
})

test('a static property and a builtin measure the key of their owner', () => {
  assert.deepEqual(
    measuredCompats({
      bcd: ['api.AbortSignal.timeout_static', 'api.Window.timeout_static'],
      global: ['AbortSignal', 'timeout'],
    }),
    [lookup('api.AbortSignal.timeout_static')],
  )
  assert.deepEqual(
    measuredCompats({
      bcd: ['javascript.builtins.Set.union', 'javascript.builtins.Map.union'],
      global: ['Set.prototype', 'union'],
    }),
    [lookup('javascript.builtins.Set.union')],
  )
})

test('a globalThis property measures the window or builtin key', () => {
  assert.deepEqual(
    measuredCompats({
      bcd: ['api.Window.requestIdleCallback', 'api.WorkerGlobalScope.requestIdleCallback'],
      global: ['globalThis', 'requestIdleCallback'],
    }),
    [lookup('api.Window.requestIdleCallback')],
  )
  assert.deepEqual(
    measuredCompats({bcd: ['javascript.builtins.AggregateError'], global: ['globalThis', 'AggregateError']}),
    [lookup('javascript.builtins.AggregateError')],
  )
})

// A fixed date can't make analyzeFeatures() leak forever, since maintainers close leaks by tightening baseSupport.
// A controlled target, native entries and cutoff keeps this deterministic.
const nativeFor = (...paths) => features.filter(f => f.kind === 'native' && paths.includes(f.global?.join('.')))
const floorTargets = new Map([
  ['chrome', ['125']],
  ['firefox', ['127']],
])
const floorCutoff = new Date('2024-06-14')

test('baseSupportFloor reports the leaks of a baseSupport that lacks recent checks', () => {
  const {enforced, leaks} = checkBaseSupportFloor(
    floorTargets,
    nativeFor('URL.canParse', 'AbortSignal.any'),
    new Map(),
    floorCutoff,
  )
  assert.deepEqual(enforced, [
    ['chrome', '120'],
    ['firefox', '124'],
  ])
  assert.deepEqual(
    leaks.map(({browser, enforced: version}) => [browser, version]),
    [
      ['chrome', '120'],
      ['firefox', '124'],
    ],
  )
  const featureIds = browser => leaks.find(leak => leak.browser === browser).features.map(({feature}) => feature)
  assert.equal(featureIds('chrome').includes('set-methods'), true)
  assert.equal(featureIds('firefox').includes('async-clipboard'), true)
  assert.equal(featureIds('firefox').includes('set-methods'), true)
})

test('adding the missing checks clears the baseSupportFloor leaks', () => {
  const {enforced, leaks} = checkBaseSupportFloor(
    floorTargets,
    nativeFor('URL.canParse', 'AbortSignal.any', 'Set.prototype.union', 'ShadowRoot.prototype.clonable'),
    new Map(),
    floorCutoff,
  )
  assert.deepEqual(enforced, [
    ['chrome', '124'],
    ['firefox', '127'],
  ])
  assert.deepEqual(leaks, [])
})

test('baseSupport leaks are warnings that never become errors', () => {
  withBrowserslist('baseline widely available on 2027-02-01', () => {
    const {errors} = analyzeFeatures()
    assert.equal(
      errors.some(error => error.startsWith('baseSupport runtime floor for ')),
      false,
    )
  })
})

test('a removed old implementation does not hide a newer one above the target', () => {
  assert.equal(isRemovedAtFloor(compat([{version_added: '130'}, removed]), targets), false)
})

test('a permanently removed implementation is removed at the floor', () => {
  assert.equal(isRemovedAtFloor(compat([removed]), targets), true)
})

test('a removed old implementation with a newer one at the target has no gap', () => {
  assert.equal(isRemovedAtFloor(compat([{version_added: '100'}, removed]), targets), true)
})

test('an implementation added above the target is not removed', () => {
  assert.equal(isRemovedAtFloor(compat({version_added: '130'}), targets), false)
})

test('a browserslist query that resolves to no targets is an error', () => {
  const previous = process.env.BROWSERSLIST
  process.env.BROWSERSLIST = '> 100%'
  try {
    const {errors} = analyzeFeatures()
    assert.equal(
      errors.some(error => error.includes('no targets')),
      true,
    )
  } finally {
    if (previous === undefined) delete process.env.BROWSERSLIST
    else process.env.BROWSERSLIST = previous
  }
})
