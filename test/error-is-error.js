import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/error-is-error.ts'

const nativeDescriptor = Object.getOwnPropertyDescriptor(Error, 'isError')
const nativeIsError = nativeDescriptor?.value

const restore = () => {
  if (nativeDescriptor) Object.defineProperty(Error, 'isError', nativeDescriptor)
  else delete Error.isError
}

// The polyfilled function, installed over nothing.
const polyfilled = () => {
  delete Error.isError
  apply()
  return Error.isError
}

// Behaves like Safari 18.4: delegates to the real Error.isError, except that it returns false for a DOMException. A
// browser with no native implementation gets the polyfill to delegate to.
const partialNative = () => {
  const base = nativeIsError ?? polyfilled()
  return {
    isError(value) {
      return value instanceof DOMException ? false : base(value)
    },
  }.isError
}

class CustomError extends Error {}
class TaggedError extends Error {
  get [Symbol.toStringTag]() {
    return 'Custom'
  }
}

const withIframe = fn => {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  try {
    return fn(iframe.contentWindow)
  } finally {
    iframe.remove()
  }
}

const samples = () => ({
  undefined,
  null: null,
  number: 1,
  string: 'Error',
  boolean: true,
  symbol: Symbol('s'),
  bigint: 1n,
  'plain object': {},
  array: [],
  function: () => {},
  Error: new Error('x'),
  TypeError: new TypeError('x'),
  RangeError: new RangeError('x'),
  AggregateError: new AggregateError([], 'x'),
  'Error subclass': new CustomError('x'),
  'Error subclass with a toStringTag': new TaggedError('x'),
  'Error with an own toStringTag': Object.assign(new Error('x'), {[Symbol.toStringTag]: 'Other'}),
  'Error with a non-string toStringTag': Object.assign(new Error('x'), {[Symbol.toStringTag]: 1}),
  'Error with a uncloneable property': Object.assign(new Error('x'), {[Symbol.toStringTag]: 'Other', fn() {}}),
  'Error with a message getter': Object.defineProperty(new Error('x'), 'message', {get: () => 'x'}),
  DOMException: new DOMException('x', 'AbortError'),
  'Object.create(Error.prototype)': Object.create(Error.prototype),
  'Object.create(TypeError.prototype)': Object.create(TypeError.prototype),
  'Object.create(DOMException.prototype)': Object.create(DOMException.prototype),
  'tagged Error.prototype object': Object.create(Error.prototype, {[Symbol.toStringTag]: {value: 'Error'}}),
  'spoofed Error tag': {[Symbol.toStringTag]: 'Error'},
  'spoofed DOMException tag': {[Symbol.toStringTag]: 'DOMException'},
  'spoofed name and message': {name: 'Error', message: 'x', stack: 'x'},
  'Error.prototype': Error.prototype,
  'DOMException.prototype': DOMException.prototype,
  'Proxy of an Error': new Proxy(new Error('x'), {}),
  'Proxy of a DOMException': new Proxy(new DOMException('x'), {}),
  'Proxy of a plain object': new Proxy({}, {}),
  'Proxy claiming a tag': new Proxy({}, {has: () => true}),
  'Error-like Event': new Event('error'),
  ErrorEvent: new ErrorEvent('error', {error: new Error('x')}),
  'Error wrapper object': {error: new Error('x')},
})

describe('error-is-error', () => {
  afterEach(restore)

  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  describe('apply', () => {
    it('installs Error.isError when missing', () => {
      delete Error.isError
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
    })

    it('installs a writable, configurable, non-enumerable method like the native one', () => {
      const isError = polyfilled()
      expect(Object.getOwnPropertyDescriptor(Error, 'isError')).to.eql({
        value: isError,
        writable: true,
        enumerable: false,
        configurable: true,
      })
      expect(isError.name).to.equal('isError')
      expect(isError.length).to.equal(1)
      expect(() => new isError({})).to.throw(TypeError)
    })

    it('leaves a native implementation alone', () => {
      function isError() {
        return true
      }
      Object.defineProperty(Error, 'isError', {value: isError, writable: true, configurable: true})
      apply()
      expect(Error.isError).to.equal(isError)
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(false)
    })

    it('completes a partial native implementation that returns false for DOMException (Safari 18.4)', () => {
      const delegating = partialNative()
      Object.defineProperty(Error, 'isError', {value: delegating, writable: true, configurable: true})

      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
      expect(Error.isError).to.not.equal(delegating)
      expect(Error.isError(new DOMException())).to.equal(true)
      expect(Error.isError(new TypeError())).to.equal(true)
      expect(Error.isError(Object.create(DOMException.prototype))).to.equal(false)
      expect(Error.isError({[Symbol.toStringTag]: 'DOMException'})).to.equal(false)
      expect(Error.isError({})).to.equal(false)
      expect(Error.isError.name).to.equal('isError')
      expect(Error.isError.length).to.equal(1)
    })

    it('does not reinstall once the partial implementation has been completed', () => {
      Object.defineProperty(Error, 'isError', {value: partialNative(), writable: true, configurable: true})
      apply()
      const completed = Error.isError
      apply()
      expect(Error.isError).to.equal(completed)
    })
  })

  describe('isError', () => {
    it('returns false for primitives, null and undefined', () => {
      const isError = polyfilled()
      for (const value of [undefined, null, 0, 'Error', true, Symbol('s'), 1n]) {
        expect(isError(value), String(typeof value)).to.equal(false)
      }
      expect(isError()).to.equal(false)
    })

    it('returns true for errors, subclasses and DOMException', () => {
      const isError = polyfilled()
      for (const value of [
        new Error(),
        new TypeError(),
        new RangeError(),
        new AggregateError([]),
        new CustomError(),
        new TaggedError(),
        new DOMException(),
      ]) {
        expect(isError(value), String(value)).to.equal(true)
      }
    })

    it('returns false for lookalikes and spoofs', () => {
      const isError = polyfilled()
      for (const value of [
        {},
        () => {},
        Object.create(Error.prototype),
        Object.create(DOMException.prototype),
        {[Symbol.toStringTag]: 'Error'},
        {[Symbol.toStringTag]: 'DOMException'},
      ]) {
        expect(isError(value)).to.equal(false)
      }
    })

    it('recognises errors from another realm', () => {
      const isError = polyfilled()
      withIframe(win => {
        expect(isError(new win.Error()), 'Error').to.equal(true)
        expect(isError(new win.TypeError()), 'TypeError').to.equal(true)
        expect(isError(new win.DOMException()), 'DOMException').to.equal(true)
        expect(isError(Object.create(win.Error.prototype)), 'Object.create(Error.prototype)').to.equal(false)
        expect(isError(Object.create(win.DOMException.prototype)), 'Object.create(DOMException.prototype)').to.equal(
          false,
        )
        expect(isError({[win.Symbol.toStringTag]: 'Error'}), 'spoof').to.equal(false)
        const tag = {[Symbol.toStringTag]: 'Other'}
        expect(isError(Object.assign(new win.Error(), tag)), 'tagged Error').to.equal(true)
        expect(isError(Object.assign(new win.Object(), tag)), 'tagged plain object').to.equal(false)
        expect(isError(Object.assign(Object.create(win.Error.prototype), tag)), 'tagged lookalike').to.equal(false)
      })
    })

    it('does not structuredClone values that cannot be errors, or DOMException', () => {
      const isError = polyfilled()
      const original = globalThis.structuredClone
      let cloneCalls = 0
      globalThis.structuredClone = () => {
        cloneCalls++
        throw new Error('structuredClone must not be called')
      }
      try {
        for (const value of [new Uint8Array(4), new Map(), new Set(), document.createElement('div')]) {
          expect(isError(value), Object.prototype.toString.call(value)).to.equal(false)
        }
        const tagged = {[Symbol.toStringTag]: 'Data', message: 'message', name: 'notAnError'}
        expect(isError(tagged), 'tagged plain object with own message and name').to.equal(false)
        expect(isError(new DOMException('x', 'AbortError')), 'DOMException').to.equal(true)
        withIframe(win => {
          expect(isError(new win.DOMException()), 'cross-realm DOMException').to.equal(true)
        })
        expect(isError(new Error()), 'Error').to.equal(true)
        expect(isError({}), 'plain object').to.equal(false)
      } finally {
        globalThis.structuredClone = original
      }
      expect(cloneCalls).to.equal(0)
    })

    for (const [mode, getIsError] of [
      ['without a native implementation', polyfilled],
      [
        'with a partial native implementation (Safari 18.4)',
        () => {
          Object.defineProperty(Error, 'isError', {value: partialNative(), writable: true, configurable: true})
          apply()
          return Error.isError
        },
      ],
    ]) {
      it(`handles Error, {}, DOMException and their spoofs ${mode}`, () => {
        const isError = getIsError()
        expect(isError(new Error()), 'Error').to.equal(true)
        expect(isError({}), '{}').to.equal(false)
        expect(isError(new DOMException()), 'DOMException').to.equal(true)
        expect(isError(Object.create(DOMException.prototype)), 'Object.create(DOMException.prototype)').to.equal(false)
        expect(isError({[Symbol.toStringTag]: 'DOMException'}), 'spoofed tag').to.equal(false)
        withIframe(win => {
          expect(isError(new win.DOMException()), 'cross-realm DOMException').to.equal(true)
          expect(isError(Object.create(win.DOMException.prototype)), 'cross-realm Object.create').to.equal(false)
        })
      })
    }

    it('returns false for a revoked Proxy and a throwing Symbol.toStringTag getter', () => {
      const isError = polyfilled()
      const {proxy, revoke} = Proxy.revocable({}, {})
      revoke()
      const throwingTag = {
        get [Symbol.toStringTag]() {
          throw new Error('boom')
        },
      }
      expect(isError(proxy), 'revoked Proxy').to.equal(false)
      expect(isError(throwingTag), 'throwing toStringTag').to.equal(false)
    })

    it('does not depend on its receiver', () => {
      const isError = polyfilled()
      expect(isError.call(undefined, new Error())).to.equal(true)
      expect(isError.call({}, {})).to.equal(false)
    })

    // Skipped in a browser that has no native implementation to compare against
    const describeNative = typeof nativeIsError === 'function' ? describe : describe.skip

    describeNative('compared with the native implementation', () => {
      it('matches for every sample', () => {
        const isError = polyfilled()
        for (const [name, value] of Object.entries(samples())) {
          // Safari 18.4 returns false for DOMException, which the polyfill intentionally corrects
          if (/DOMException/.test(name) && nativeIsError(new DOMException()) !== true) continue
          expect(isError(value), name).to.equal(nativeIsError(value))
        }
      })

      it('matches for errors from another realm', () => {
        const isError = polyfilled()
        withIframe(win => {
          const values = {
            Error: new win.Error(),
            TypeError: new win.TypeError(),
            AggregateError: new win.AggregateError([]),
            DOMException: new win.DOMException(),
            'Object.create(Error.prototype)': Object.create(win.Error.prototype),
            'Object.create(DOMException.prototype)': Object.create(win.DOMException.prototype),
            'spoofed Error tag': {[win.Symbol.toStringTag]: 'Error'},
            'spoofed DOMException tag': {[win.Symbol.toStringTag]: 'DOMException'},
          }
          for (const [name, value] of Object.entries(values)) {
            if (/DOMException/.test(name) && nativeIsError(new DOMException()) !== true) continue
            expect(isError(value), name).to.equal(nativeIsError(value))
          }
        })
      })

      it('matches for a revoked Proxy and a throwing Symbol.toStringTag getter', () => {
        const isError = polyfilled()
        const {proxy, revoke} = Proxy.revocable({}, {})
        revoke()
        const throwingTag = {
          get [Symbol.toStringTag]() {
            throw new Error('boom')
          },
        }
        expect(nativeIsError(proxy), 'native revoked Proxy').to.equal(false)
        expect(nativeIsError(throwingTag), 'native throwing toStringTag').to.equal(false)
        expect(isError(proxy), 'revoked Proxy').to.equal(false)
        expect(isError(throwingTag), 'throwing toStringTag').to.equal(false)
      })

      it('has the same name and length', () => {
        const isError = polyfilled()
        expect(isError.name).to.equal(nativeIsError.name)
        expect(isError.length).to.equal(nativeIsError.length)
      })

      it('is non-constructible like the native one', () => {
        const isError = polyfilled()
        expect(() => new nativeIsError({})).to.throw(TypeError)
        expect(() => new isError({})).to.throw(TypeError)
      })
    })
  })
})
