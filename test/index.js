import {expect} from 'chai'
import {apply, baseSupport, isPolyfilled, isSupported} from '../src/index.ts'

describe('index', () => {
  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(baseSupport).to.equal(true)
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  describe('baseSupport floor', () => {
    const requiredFeatures = [
      ['Array.prototype.toSorted', Array.prototype, 'toSorted'],
      ['Array.prototype.toReversed', Array.prototype, 'toReversed'],
      ['Array.prototype.toSpliced', Array.prototype, 'toSpliced'],
      ['Array.prototype.with', Array.prototype, 'with'],
      ['Array.prototype.findLast', Array.prototype, 'findLast'],
      ['Array.prototype.findLastIndex', Array.prototype, 'findLastIndex'],
      ['String.prototype.toWellFormed', String.prototype, 'toWellFormed'],
      ['String.prototype.isWellFormed', String.prototype, 'isWellFormed'],
      ['AbortSignal.any', AbortSignal, 'any'],
      ['URL.canParse', URL, 'canParse'],
      ['URL.parse', URL, 'parse'],
      ['Request.prototype.bytes', Request.prototype, 'bytes'],
      ['globalThis.reportError', globalThis, 'reportError'],
    ]

    for (const [label, target, prop] of requiredFeatures) {
      it(`returns false when ${label} is absent`, async () => {
        const descriptor = Object.getOwnPropertyDescriptor(target, prop)
        expect(descriptor, `${label} should exist on the test browser`).to.not.equal(undefined)
        delete target[prop]
        try {
          const fresh = await import(`../src/index.ts?missing=${encodeURIComponent(label)}`)
          expect(fresh.baseSupport).to.equal(false)
          expect(fresh.isSupported()).to.equal(false)
        } finally {
          Object.defineProperty(target, prop, descriptor)
        }
      })
    }
  })
})
