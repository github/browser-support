import assert from 'node:assert/strict'
import {test} from 'node:test'
import {analyzeFeatures, isRemovedAtFloor} from './analyze-features.js'

const targets = new Map([['firefox', ['126']]])
const compat = firefox => ({support: {firefox}})
const removed = {version_added: '50', version_removed: '60'}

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
