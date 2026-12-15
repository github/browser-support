import {expect} from 'chai'
import {apply, baseSupport, isPolyfilled, isSupported, polyfills} from '../src/index.ts'
import features from '../scripts/features.json'

describe('index', () => {
  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(baseSupport).to.equal(true)
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(Object.keys(polyfills).length === 0)
  })

  describe('feature manifest', () => {
    const polyfillFeatures = features.filter(feature => feature.kind === 'polyfill')

    it('lists exactly the registered polyfills', () => {
      expect(polyfillFeatures.map(feature => feature.polyfill).sort()).to.deep.equal(Object.keys(polyfills).sort())
    })

    for (const feature of polyfillFeatures) {
      it(`${feature.name} polyfill exposes isSupported, isPolyfilled, apply`, () => {
        const polyfill = polyfills[feature.polyfill]
        expect(polyfill, `polyfills.${feature.polyfill}`).to.not.equal(undefined)
        expect(polyfill.isSupported).to.be.a('function')
        expect(polyfill.isPolyfilled).to.be.a('function')
        expect(polyfill.apply).to.be.a('function')
        expect(
          Array.isArray(feature.global) &&
            feature.global.length === 2 &&
            feature.global.every(part => typeof part === 'string'),
          `${feature.name} needs global: [path, property]`,
        ).to.equal(true)
      })
    }
  })

  describe('baseSupport floor', () => {
    for (const {
      name,
      global: [path, prop],
    } of features.filter(feature => feature.kind === 'native' && feature.global)) {
      it(`returns false when ${name} is absent`, async () => {
        const target = path.split('.').reduce((object, key) => object[key], globalThis)
        const descriptor = Object.getOwnPropertyDescriptor(target, prop)
        expect(descriptor, `${name} should exist on the test browser`).to.not.equal(undefined)
        delete target[prop]
        try {
          const fresh = await import(`../src/index.ts?missing=${encodeURIComponent(name)}`)
          expect(fresh.baseSupport).to.equal(false)
          expect(fresh.isSupported()).to.equal(false)
        } finally {
          Object.defineProperty(target, prop, descriptor)
        }
      })
    }

    for (const name of ['ShadowRoot', 'CSSImportRule']) {
      it(`returns false without throwing when the ${name} constructor is missing`, async () => {
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
        expect(descriptor, `${name} should exist on the test browser`).to.not.equal(undefined)
        delete globalThis[name]
        try {
          const fresh = await import(`../src/index.ts?missing-constructor=${name}`)
          expect(fresh.baseSupport).to.equal(false)
          expect(fresh.isSupported()).to.equal(false)
        } finally {
          Object.defineProperty(globalThis, name, descriptor)
        }
      })
    }
  })
})
