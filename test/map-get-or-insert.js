import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/map-get-or-insert.ts'

const hosts = {
  Map: {proto: Map.prototype, create: () => new Map(), key: () => ({})},
  WeakMap: {proto: WeakMap.prototype, create: () => new WeakMap(), key: () => ({})},
}
const names = ['getOrInsert', 'getOrInsertComputed']

const originals = []
for (const {proto} of Object.values(hosts)) {
  for (const name of names) originals.push([proto, name, Object.getOwnPropertyDescriptor(proto, name)])
}
const restore = () => {
  for (const [proto, name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(proto, name, descriptor)
    else delete proto[name]
  }
}

// Stands in for a browser's native method, so tests don't depend on which browser runs them.
const defineNative = (proto, name) => {
  const native = {[name]() {}}[name]
  Object.defineProperty(proto, name, {value: native, writable: true, enumerable: false, configurable: true})
  return native
}

const removeAll = () => {
  for (const {proto} of Object.values(hosts)) for (const name of names) delete proto[name]
}

// The polyfilled methods, installed over whatever the browser ships.
const polyfilled = () => {
  removeAll()
  apply()
}

const outcome = fn => {
  try {
    return {value: fn()}
  } catch (error) {
    return {error: error.constructor}
  }
}

describe('map-get-or-insert', () => {
  afterEach(restore)

  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  describe('apply', () => {
    it('installs all four methods when they are missing', () => {
      removeAll()
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
    })

    it('installs writable, configurable, non-enumerable methods named and sized like the native ones', () => {
      polyfilled()
      for (const {proto} of Object.values(hosts)) {
        for (const name of names) {
          expect(Object.getOwnPropertyDescriptor(proto, name)).to.eql({
            value: proto[name],
            writable: true,
            enumerable: false,
            configurable: true,
          })
          expect(proto[name].name).to.equal(name)
          expect(proto[name].length).to.equal(2)
          expect(() => new proto[name]()).to.throw(TypeError)
        }
      }
    })

    it('is not supported when any one method is missing', () => {
      polyfilled()
      for (const {proto} of Object.values(hosts)) {
        for (const name of names) {
          const descriptor = Object.getOwnPropertyDescriptor(proto, name)
          delete proto[name]
          expect(isSupported()).to.equal(false)
          Object.defineProperty(proto, name, descriptor)
          expect(isSupported()).to.equal(true)
        }
      }
    })

    it('only installs the methods that are missing', () => {
      removeAll()
      const nativeMapGetOrInsert = defineNative(Map.prototype, 'getOrInsert')
      const nativeWeakMapComputed = defineNative(WeakMap.prototype, 'getOrInsertComputed')
      expect(isSupported()).to.equal(false)
      apply()
      expect(Map.prototype.getOrInsert).to.equal(nativeMapGetOrInsert)
      expect(WeakMap.prototype.getOrInsertComputed).to.equal(nativeWeakMapComputed)
      expect(Map.prototype.getOrInsertComputed).to.be.a('function').and.not.equal(nativeMapGetOrInsert)
      expect(WeakMap.prototype.getOrInsert).to.be.a('function')
      expect(new Map().getOrInsertComputed('a', () => 1)).to.equal(1)
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(false)
    })

    it('leaves native methods alone', () => {
      removeAll()
      const natives = []
      for (const {proto} of Object.values(hosts))
        for (const name of names) natives.push([proto, name, defineNative(proto, name)])
      apply()
      for (const [proto, name, native] of natives) expect(proto[name]).to.equal(native)
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(false)
    })
  })

  for (const [hostName, {create, key}] of Object.entries(hosts)) {
    describe(`${hostName}.prototype`, () => {
      beforeEach(polyfilled)

      describe('getOrInsert', () => {
        it('inserts and returns the value when the key is absent', () => {
          const map = create()
          const k = key()
          expect(map.getOrInsert(k, 'v')).to.equal('v')
          expect(map.get(k)).to.equal('v')
        })

        it('returns the existing value without replacing it', () => {
          const map = create()
          const k = key()
          map.set(k, 'old')
          expect(map.getOrInsert(k, 'new')).to.equal('old')
          expect(map.get(k)).to.equal('old')
        })

        it('treats an existing undefined value as present', () => {
          const map = create()
          const k = key()
          map.set(k, undefined)
          expect(map.getOrInsert(k, 'new')).to.equal(undefined)
          expect(map.get(k)).to.equal(undefined)
        })

        it('throws a TypeError for a receiver of the wrong type', () => {
          const other = hostName === 'Map' ? new WeakMap() : new Map()
          const fake = {has: () => false, get() {}, set() {}}
          const getOrInsert = hosts[hostName].proto.getOrInsert
          for (const receiver of [undefined, null, 1, {}, fake, other, new Set()]) {
            expect(() => getOrInsert.call(receiver, key(), 1)).to.throw(TypeError)
          }
        })

        it('ignores has, get and set overridden on the receiver', () => {
          const map = create()
          const k = key()
          const fail = () => {
            throw new Error('overridden method called')
          }
          Object.defineProperties(map, {has: {value: fail}, get: {value: fail}, set: {value: fail}})
          expect(map.getOrInsert(k, 1)).to.equal(1)
          expect(map.getOrInsert(k, 2)).to.equal(1)
        })
      })

      describe('getOrInsertComputed', () => {
        it('calls the callback with the key and stores its result when absent', () => {
          const map = create()
          const k = key()
          const calls = []
          const result = map.getOrInsertComputed(k, (...args) => {
            calls.push(args)
            return 'computed'
          })
          expect(result).to.equal('computed')
          expect(map.get(k)).to.equal('computed')
          expect(calls).to.have.lengthOf(1)
          expect(calls[0]).to.have.lengthOf(1)
          expect(calls[0][0]).to.equal(k)
        })

        it('calls the callback without a receiver', () => {
          let receiver = 'unset'
          create().getOrInsertComputed(key(), function () {
            // eslint-disable-next-line @typescript-eslint/no-this-alias, @typescript-eslint/no-invalid-this
            receiver = this
          })
          expect(receiver).to.equal(undefined)
        })

        it('does not call the callback when the key is present', () => {
          const map = create()
          const k = key()
          map.set(k, 'old')
          let called = false
          expect(
            map.getOrInsertComputed(k, () => {
              called = true
            }),
          ).to.equal('old')
          expect(called).to.equal(false)
        })

        it('stores undefined when the callback returns undefined', () => {
          const map = create()
          const k = key()
          expect(map.getOrInsertComputed(k, () => {})).to.equal(undefined)
          expect(map.has(k)).to.equal(true)
          let calls = 0
          map.getOrInsertComputed(k, () => calls++)
          expect(calls).to.equal(0)
        })

        it('overwrites a key the callback inserted itself', () => {
          const map = create()
          const k = key()
          const result = map.getOrInsertComputed(k, () => {
            map.set(k, 'inner')
            return 'outer'
          })
          expect(result).to.equal('outer')
          expect(map.get(k)).to.equal('outer')
        })

        it('propagates a throwing callback and inserts nothing', () => {
          const map = create()
          const k = key()
          expect(() =>
            map.getOrInsertComputed(k, () => {
              throw new RangeError('boom')
            }),
          ).to.throw(RangeError, 'boom')
          expect(map.has(k)).to.equal(false)
        })

        it('throws a TypeError for a non-callable callback, whether or not the key is present', () => {
          const map = create()
          const k = key()
          for (const callback of [undefined, null, 1, 'f', {}, [], Symbol('s')]) {
            expect(() => map.getOrInsertComputed(k, callback)).to.throw(TypeError)
          }
          map.set(k, 1)
          expect(() => map.getOrInsertComputed(k, undefined)).to.throw(TypeError)
          expect(() => map.getOrInsertComputed(k)).to.throw(TypeError)
        })

        it('throws a TypeError, not the error from toString, for a non-callable callback that throws on coercion', () => {
          const hostile = {
            toString() {
              throw new RangeError('coerced')
            },
            [Symbol.toPrimitive]() {
              throw new RangeError('coerced')
            },
          }
          expect(() => create().getOrInsertComputed(key(), hostile)).to.throw(TypeError)
        })

        it('throws a TypeError for a receiver of the wrong type', () => {
          const other = hostName === 'Map' ? new WeakMap() : new Map()
          const fake = {has: () => false, get() {}, set() {}}
          const getOrInsertComputed = hosts[hostName].proto.getOrInsertComputed
          for (const receiver of [undefined, null, 1, {}, fake, other, new Set()]) {
            expect(() => getOrInsertComputed.call(receiver, key(), () => 1)).to.throw(TypeError)
          }
        })

        it('ignores has, get and set overridden on the receiver', () => {
          const map = create()
          const k = key()
          const fail = () => {
            throw new Error('overridden method called')
          }
          Object.defineProperties(map, {has: {value: fail}, get: {value: fail}, set: {value: fail}})
          expect(map.getOrInsertComputed(k, () => 1)).to.equal(1)
          expect(map.getOrInsertComputed(k, () => 2)).to.equal(1)
        })
      })
    })
  }

  describe('map keys', () => {
    beforeEach(polyfilled)

    it('stores -0 as +0', () => {
      const map = new Map()
      map.getOrInsert(-0, 'a')
      expect(Object.is([...map.keys()][0], 0)).to.equal(true)
      const computed = new Map()
      computed.getOrInsertComputed(-0, () => 'a')
      expect(Object.is([...computed.keys()][0], 0)).to.equal(true)
    })

    it('finds an existing key with SameValueZero', () => {
      const map = new Map([[0, 'zero'], [NaN, 'nan']]) // prettier-ignore
      expect(map.getOrInsert(-0, 'x')).to.equal('zero')
      expect(map.getOrInsert(NaN, 'x')).to.equal('nan')
      expect(map.getOrInsertComputed(-0, () => 'x')).to.equal('zero')
      expect(map.size).to.equal(2)
    })

    it('passes +0 to the callback when given -0', () => {
      let received
      new Map().getOrInsertComputed(-0, k => {
        received = k
      })
      expect(Object.is(received, 0)).to.equal(true)
    })

    it('accepts any value as a key', () => {
      const map = new Map()
      for (const k of [undefined, null, 'a', 1, 1n, true, Symbol('s'), Symbol.for('r'), {}, () => {}]) {
        expect(map.getOrInsert(k, 'v')).to.equal('v')
        expect(map.get(k)).to.equal('v')
      }
    })
  })

  describe('weakmap keys', () => {
    beforeEach(polyfilled)

    it('accepts objects, functions and non-registered symbols', () => {
      const map = new WeakMap()
      for (const k of [{}, [], () => {}, Symbol('s'), Symbol.iterator]) {
        expect(map.getOrInsert(k, 'v')).to.equal('v')
        expect(map.getOrInsertComputed(k, () => 'other')).to.equal('v')
      }
    })

    it('throws a TypeError for a key that cannot be held weakly', () => {
      const map = new WeakMap()
      for (const k of [undefined, null, 'a', 1, 1n, true, Symbol.for('registered')]) {
        expect(() => map.getOrInsert(k, 1), String(typeof k)).to.throw(TypeError)
        expect(() => map.getOrInsertComputed(k, () => 1), String(typeof k)).to.throw(TypeError)
      }
    })

    it('throws for an invalid key before calling the callback', () => {
      let called = false
      expect(() =>
        new WeakMap().getOrInsertComputed(1, () => {
          called = true
        }),
      ).to.throw(TypeError)
      expect(called).to.equal(false)
    })
  })

  describe('compared with the native implementation', () => {
    const native = {}
    for (const [hostName, {proto}] of Object.entries(hosts)) {
      for (const name of names) native[`${hostName}.${name}`] = proto[name]
    }

    // Skipped in a browser that has no native implementation to compare against
    const hasNative = Object.values(native).every(fn => typeof fn === 'function')
    const itWithNative = hasNative ? it : it.skip

    const keys = [undefined, null, 0, -0, NaN, 1, 'a', 1n, true, Symbol('s'), Symbol.for('r'), {}, () => {}]
    const callbacks = [undefined, null, 1, {}, () => 'cb', k => k, () => {}]
    // Both argument lists are tried on every key, so the present and absent branches both run
    const calls = [
      ['getOrInsert', 'v'],
      ['getOrInsert', undefined],
      ...callbacks.map(callback => ['getOrInsertComputed', callback]),
    ]
    const normalize = value => (Object.is(value, -0) ? 'negative zero' : value)

    // Receivers are rebuilt per call so that each implementation starts from the same state
    const receivers = host => {
      const filled = host.create()
      for (const k of keys) outcome(() => filled.set(k, k))
      const wrongType = host === hosts.Map ? new WeakMap() : new Map()
      return [host.create(), filled, wrongType, new Set(), {}, null, undefined, 1]
    }

    for (const [hostName, host] of Object.entries(hosts)) {
      itWithNative(`matches results, errors and stored keys across inputs for ${hostName}`, () => {
        const nativeMethods = {
          getOrInsert: native[`${hostName}.getOrInsert`],
          getOrInsertComputed: native[`${hostName}.getOrInsertComputed`],
        }
        polyfilled()
        const polyfillMethods = host.proto
        const run = (methods, method, index, args) => {
          const receiver = receivers(host)[index]
          const result = outcome(() => methods[method].call(receiver, ...args))
          const stored = receiver instanceof Map ? [...receiver].map(entry => entry.map(normalize)) : []
          return {value: normalize(result.value), error: result.error, stored}
        }
        for (let index = 0; index < receivers(host).length; index++) {
          for (const k of keys) {
            for (const [method, second] of calls) {
              const expected = run(nativeMethods, method, index, [k, second])
              const actual = run(polyfillMethods, method, index, [k, second])
              expect(actual, `${hostName} receiver#${index} ${method} ${String(k)}`).to.eql(expected)
            }
          }
        }
      })
    }
  })
})
