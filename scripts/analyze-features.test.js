import assert from 'node:assert/strict'
import {test} from 'node:test'
import {analyzeFeatures, isRemovedAtFloor, lookup, measuredCompats, runtimeAdded} from './analyze-features.js'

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

test('baseSupport rejects every version below the floor that lacks a detectable Baseline feature', () => {
  const {baseSupportFloor, errors} = analyzeFeatures()
  assert.deepEqual(baseSupportFloor.leaks, [])
  assert.deepEqual(errors, [])
})

test('a multi-key native entry measures the key of its global property', () => {
  const bcd = ['api.AbortSignal.timeout_static', 'api.AbortSignal.any_static']
  const [compatForTimeout] = measuredCompats({bcd, global: ['AbortSignal', 'timeout']})
  assert.equal(compatForTimeout, lookup(bcd[0]))
  assert.equal(measuredCompats({bcd, global: ['AbortSignal', 'timeout']}).length, 1)
  assert.equal(measuredCompats({bcd, global: ['AbortSignal', 'missing']}).length, 2)
  assert.equal(measuredCompats({bcd}).length, 2)
})

test('baseSupport leaks surface when the Baseline Widely Available date moves ahead of baseSupport', () => {
  withBrowserslist('baseline widely available on 2027-02-01', () => {
    const {baseSupportFloor, errors} = analyzeFeatures()
    assert.notEqual(baseSupportFloor.leaks.length, 0)
    assert.equal(
      errors.some(error => error.startsWith('baseSupport runtime floor for ')),
      true,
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
