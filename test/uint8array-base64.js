import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/uint8array-base64.ts'

const staticNames = ['fromBase64', 'fromHex']
const protoNames = ['toBase64', 'toHex', 'setFromBase64', 'setFromHex']

const nativeStatics = Object.fromEntries(staticNames.map(name => [name, Uint8Array[name]]))
const nativeProto = Object.fromEntries(protoNames.map(name => [name, Uint8Array.prototype[name]]))
const native = {...nativeStatics, ...nativeProto}
const originals = [
  ...staticNames.map(name => [Uint8Array, name, Object.getOwnPropertyDescriptor(Uint8Array, name)]),
  ...protoNames.map(name => [Uint8Array.prototype, name, Object.getOwnPropertyDescriptor(Uint8Array.prototype, name)]),
]

const restore = () => {
  for (const [target, name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(target, name, descriptor)
    else delete target[name]
  }
}

const removeAll = () => {
  for (const [target, name] of originals) delete target[name]
}

// Installs the polyfill over whatever the browser ships and returns its functions.
const polyfilled = () => {
  removeAll()
  apply()
  const result = {}
  for (const name of staticNames) result[name] = Uint8Array[name]
  for (const name of protoNames) result[name] = Uint8Array.prototype[name]
  return result
}

const outcome = fn => {
  try {
    return {value: fn()}
  } catch (e) {
    return {error: e.name}
  }
}

// Seeded so failures reproduce
const prng = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const bytesOf = (length, random) => Uint8Array.from({length}, () => Math.floor(random() * 256))

const alphabets = ['base64', 'base64url']
const lastChunks = ['loose', 'strict', 'stop-before-partial']

describe('uint8array-base64', () => {
  let poly

  before(() => {
    poly = polyfilled()
    restore()
  })
  afterEach(restore)

  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  describe('apply', () => {
    it('installs every method when all are missing', () => {
      removeAll()
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
      expect(Uint8Array.fromBase64('AQID')).to.eql(new Uint8Array([1, 2, 3]))
      expect(new Uint8Array([1, 2, 3]).toBase64()).to.equal('AQID')
    })

    it('installs non-enumerable, writable, configurable methods', () => {
      removeAll()
      apply()
      for (const name of staticNames) {
        expect(Object.getOwnPropertyDescriptor(Uint8Array, name)).to.eql({
          value: Uint8Array[name],
          writable: true,
          enumerable: false,
          configurable: true,
        })
      }
      for (const name of protoNames) {
        expect(Object.getOwnPropertyDescriptor(Uint8Array.prototype, name)).to.eql({
          value: Uint8Array.prototype[name],
          writable: true,
          enumerable: false,
          configurable: true,
        })
      }
    })

    it('only installs the methods that are missing', () => {
      removeAll()
      const fakes = {}
      for (const name of ['fromHex', 'toBase64']) {
        const target = name === 'fromHex' ? Uint8Array : Uint8Array.prototype
        fakes[name] = function fake() {}
        Object.defineProperty(target, name, {value: fakes[name], writable: true, configurable: true})
      }
      expect(isSupported()).to.equal(false)
      apply()
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(false)
      expect(Uint8Array.fromHex).to.equal(fakes.fromHex)
      expect(Uint8Array.prototype.toBase64).to.equal(fakes.toBase64)
      expect(Uint8Array.fromBase64).to.be.a('function')
      expect(Uint8Array.prototype.toHex).to.be.a('function')
      expect(Uint8Array.prototype.setFromBase64).to.be.a('function')
      expect(Uint8Array.prototype.setFromHex).to.be.a('function')
    })

    it('leaves native methods alone', () => {
      apply()
      for (const name of staticNames) expect(Uint8Array[name]).to.equal(native[name])
      for (const name of protoNames) expect(Uint8Array.prototype[name]).to.equal(native[name])
      expect(isPolyfilled()).to.equal(false)
    })

    it('returns before looking up %TypedArray%.prototype when every method exists', () => {
      removeAll()
      for (const name of staticNames) Object.defineProperty(Uint8Array, name, {value() {}, configurable: true})
      for (const name of protoNames) Object.defineProperty(Uint8Array.prototype, name, {value() {}, configurable: true})
      const {getPrototypeOf, getOwnPropertyDescriptor} = Object
      let lookups = 0
      Object.getPrototypeOf = (...args) => {
        lookups++
        return getPrototypeOf(...args)
      }
      Object.getOwnPropertyDescriptor = (...args) => {
        lookups++
        return getOwnPropertyDescriptor(...args)
      }
      try {
        apply()
      } finally {
        Object.getPrototypeOf = getPrototypeOf
        Object.getOwnPropertyDescriptor = getOwnPropertyDescriptor
      }
      expect(lookups).to.equal(0)
    })

    it('encodes every byte value to hex', () => {
      const all = Uint8Array.from({length: 256}, (_, i) => i)
      const expected = Array.from(all, i => i.toString(16).padStart(2, '0')).join('')
      expect(polyfilled().toHex.call(all)).to.equal(expected)
    })
  })

  describe('function shape', () => {
    for (const name of [...staticNames, ...protoNames]) {
      it(`${name} matches the native name, length and constructor-ness`, () => {
        const nativeFn = native[name]
        const fn = poly[name]
        expect(fn).to.not.equal(nativeFn)
        expect(fn.name).to.equal(nativeFn.name)
        expect(fn.length).to.equal(nativeFn.length)
        expect(Object.hasOwn(fn, 'prototype')).to.equal(Object.hasOwn(nativeFn, 'prototype'))
        expect(() => Reflect.construct(String, [], fn)).to.throw(TypeError)
      })
    }
  })

  describe('differential against native', () => {
    it('round trips every length 0..20 for both alphabets and omitPadding', () => {
      const random = prng(1)
      for (let length = 0; length <= 20; length++) {
        const bytes = bytesOf(length, random)
        expect(poly.toHex.call(bytes)).to.equal(native.toHex.call(bytes))
        expect(poly.fromHex(native.toHex.call(bytes))).to.eql(bytes)
        for (const alphabet of alphabets) {
          for (const omitPadding of [false, true]) {
            const encoded = native.toBase64.call(bytes, {alphabet, omitPadding})
            expect(poly.toBase64.call(bytes, {alphabet, omitPadding})).to.equal(encoded)
            for (const lastChunkHandling of lastChunks) {
              const options = {alphabet, lastChunkHandling}
              expect(outcome(() => poly.fromBase64(encoded, options))).to.eql(
                outcome(() => native.fromBase64(encoded, options)),
              )
            }
            expect(poly.fromBase64(encoded, {alphabet})).to.eql(bytes)
          }
        }
      }
    })

    it('handles large inputs without overflowing the call stack', () => {
      const bytes = bytesOf(64 * 1024, prng(2))
      const encoded = native.toBase64.call(bytes)
      expect(poly.toBase64.call(bytes)).to.equal(encoded)
      expect(poly.toBase64.call(bytes, {alphabet: 'base64url', omitPadding: true})).to.equal(
        native.toBase64.call(bytes, {alphabet: 'base64url', omitPadding: true}),
      )
      expect(poly.fromBase64(encoded)).to.eql(bytes)
      expect(poly.toHex.call(bytes)).to.equal(native.toHex.call(bytes))
      expect(poly.fromHex(native.toHex.call(bytes))).to.eql(bytes)
      const target = new Uint8Array(bytes.length)
      expect(poly.setFromBase64.call(target, encoded)).to.eql({read: encoded.length, written: bytes.length})
      expect(target).to.eql(bytes)
    })

    it('matches native for multi-MiB inputs', function () {
      // eslint-disable-next-line @typescript-eslint/no-invalid-this
      this.timeout(10000)
      const same = (actual, expected) => {
        expect(actual.length).to.equal(expected.length)
        expect(actual.buffer.byteLength).to.equal(expected.buffer.byteLength)
        for (let i = 0; i < expected.length; i++) if (actual[i] !== expected[i]) expect.fail(`byte ${i} differs`)
      }
      const bytes = bytesOf(2 * 1024 * 1024 + 1, prng(5))
      const encoded = native.toBase64.call(bytes)
      const hex = native.toHex.call(bytes)
      same(poly.fromBase64(encoded), bytes)
      same(poly.fromHex(hex), bytes)

      // Whitespace and a missing final chunk make the decoded size smaller than the length based upper bound
      const spaced = encoded.replace(/(.{76})/g, '$1\r\n')
      same(poly.fromBase64(spaced), native.fromBase64(spaced))
      const unpadded = native.toBase64.call(bytes, {alphabet: 'base64url', omitPadding: true})
      same(poly.fromBase64(unpadded, {alphabet: 'base64url'}), native.fromBase64(unpadded, {alphabet: 'base64url'}))
      same(
        poly.fromBase64(encoded, {lastChunkHandling: 'stop-before-partial'}),
        native.fromBase64(encoded, {lastChunkHandling: 'stop-before-partial'}),
      )

      for (const [name, string] of [
        ['setFromBase64', encoded],
        ['setFromBase64', spaced],
        ['setFromHex', hex],
      ]) {
        for (const size of [bytes.length, bytes.length + 5, 512 * 1024 + 2]) {
          const expected = new Uint8Array(size).fill(0xaa)
          const actual = new Uint8Array(size).fill(0xaa)
          expect(poly[name].call(actual, string), `${name} ${size}`).to.eql(native[name].call(expected, string))
          same(actual, expected)
        }
      }

      const broken = `${encoded.slice(0, 1024 * 1024)}!${encoded.slice(1024 * 1024)}`
      // Check the spec's prefix/suffix postcondition directly rather than comparing with native's partial buffer:
      // V8's SIMD decoder can overwrite a byte at the error boundary on some x86_64 CPUs for multi-MiB inputs.
      const prefixBytes = (1024 * 1024 * 3) / 4
      const actual = new Uint8Array(bytes.length).fill(0xaa)
      expect(outcome(() => poly.setFromBase64.call(actual, broken))).to.eql({error: 'SyntaxError'})
      for (let i = 0; i < actual.length; i++) {
        const want = i < prefixBytes ? bytes[i] : 0xaa
        if (actual[i] !== want) expect.fail(`byte ${i} is ${actual[i]}, expected ${want}`)
      }
      expect(outcome(() => poly.fromBase64(broken))).to.eql({error: 'SyntaxError'})
    })

    it('matches native for fuzzed base64 input in every mode', () => {
      const random = prng(3)
      const chars = 'AQgwAQgwAQgwAQgw+/-_  \n\t\f\r\v==!é\u2028'
      const sizes = [0, 1, 2, 3, 4, 5, 7, 12]
      const pick = list => list[Math.floor(random() * list.length)]
      for (let i = 0; i < 4000; i++) {
        let string = ''
        for (let n = Math.floor(random() * 13); n > 0; n--) string += pick(chars)
        const size = pick(sizes)
        for (const alphabet of alphabets) {
          for (const lastChunkHandling of lastChunks) {
            const options = {alphabet, lastChunkHandling}
            expect(
              outcome(() => poly.fromBase64(string, options)),
              JSON.stringify([string, options]),
            ).to.eql(outcome(() => native.fromBase64(string, options)))
            const expected = new Uint8Array(size).fill(0xaa)
            const actual = new Uint8Array(size).fill(0xaa)
            const expectedOutcome = outcome(() => native.setFromBase64.call(expected, string, options))
            const actualOutcome = outcome(() => poly.setFromBase64.call(actual, string, options))
            expect(actualOutcome, JSON.stringify([string, options, size])).to.eql(expectedOutcome)
            expect(actual, JSON.stringify([string, options, size])).to.eql(expected)
          }
        }
      }
    })

    it('matches native for fuzzed hex input', () => {
      const random = prng(4)
      const chars = '0123456789abcdefABCDEFgG x\n-é'
      const sizes = [0, 1, 2, 3, 5, 8]
      const pick = list => list[Math.floor(random() * list.length)]
      for (let i = 0; i < 4000; i++) {
        let string = ''
        for (let n = Math.floor(random() * 11); n > 0; n--) string += pick(chars)
        if (random() < 0.5) string = string.slice(0, string.length & ~1)
        expect(
          outcome(() => poly.fromHex(string)),
          string,
        ).to.eql(outcome(() => native.fromHex(string)))
        const size = pick(sizes)
        const expected = new Uint8Array(size).fill(0xaa)
        const actual = new Uint8Array(size).fill(0xaa)
        const expectedOutcome = outcome(() => native.setFromHex.call(expected, string))
        expect(
          outcome(() => poly.setFromHex.call(actual, string)),
          JSON.stringify([string, size]),
        ).to.eql(expectedOutcome)
        expect(actual, JSON.stringify([string, size])).to.eql(expected)
      }
    })

    it('matches native for well formed inputs written into a larger target at an offset', () => {
      const backing = new Uint8Array(10).fill(7)
      const expected = backing.slice()
      const actual = backing.slice()
      const view = array => array.subarray(2, 6)
      expect(poly.setFromBase64.call(view(actual), ' QU JD\nRE VG ')).to.eql(
        native.setFromBase64.call(view(expected), ' QU JD\nRE VG '),
      )
      expect(actual).to.eql(expected)
    })
  })

  describe('argument validation', () => {
    const notStrings = [
      undefined,
      null,
      1,
      true,
      Symbol('x'),
      {},
      ['AQ=='],
      new String('AQ=='),
      {toString: () => 'AQ=='},
    ]
    const badOptions = [
      null,
      1,
      'base64',
      true,
      Symbol('x'),
      {alphabet: 'x'},
      {alphabet: null},
      {alphabet: 1},
      {alphabet: new String('base64')},
      {alphabet: 'BASE64'},
      {lastChunkHandling: 'x'},
      {lastChunkHandling: null},
      {lastChunkHandling: new String('loose')},
    ]
    const goodOptions = [undefined, {}, () => {}, [], {alphabet: undefined, lastChunkHandling: undefined}]

    it('requires a string without coercion', () => {
      for (const value of notStrings) {
        for (const name of ['fromBase64', 'fromHex']) {
          expect(outcome(() => poly[name](value)).error, name).to.equal('TypeError')
          expect(outcome(() => poly[name](value))).to.eql(outcome(() => native[name](value)))
        }
        for (const name of ['setFromBase64', 'setFromHex']) {
          expect(outcome(() => poly[name].call(new Uint8Array(4), value)).error, name).to.equal('TypeError')
        }
      }
    })

    it('validates options like native', () => {
      for (const options of badOptions) {
        for (const name of ['fromBase64', 'setFromBase64']) {
          const target = new Uint8Array(4)
          const actual = outcome(() =>
            name === 'fromBase64' ? poly[name]('AQ==', options) : poly[name].call(target, 'AQ==', options),
          )
          expect(actual, `${name} ${String(options)}`).to.eql(
            outcome(() =>
              name === 'fromBase64'
                ? native[name]('AQ==', options)
                : native[name].call(new Uint8Array(4), 'AQ==', options),
            ),
          )
          expect(actual.error).to.equal('TypeError')
        }
        if (!('lastChunkHandling' in Object(options))) {
          expect(outcome(() => poly.toBase64.call(new Uint8Array(1), options)).error).to.equal('TypeError')
        }
      }
      for (const options of goodOptions) {
        expect(poly.fromBase64('AQ==', options)).to.eql(new Uint8Array([1]))
        expect(poly.toBase64.call(new Uint8Array([1]), options)).to.equal('AQ==')
      }
    })

    it('reads options in the specified order and coerces omitPadding to boolean', () => {
      const trace = (list, values = {}) =>
        new Proxy(
          {},
          {
            get(target, key) {
              list.push(key)
              return values[key]
            },
          },
        )
      const run = impl => {
        const log = []
        const calls = {
          fromBase64: () => impl.fromBase64('AQ==', trace(log)),
          toBase64: () => impl.toBase64.call(new Uint8Array(1), trace(log, {omitPadding: 'yes'})),
          setFromBase64: () => impl.setFromBase64.call(new Uint8Array(1), 'AQ==', trace(log)),
          invalidAlphabet: () =>
            outcome(() => impl.fromBase64('AQ==', trace(log, {alphabet: 'x', lastChunkHandling: 'x'}))),
        }
        const results = Object.values(calls).map(call => call())
        return {log, results}
      }
      const expected = run(native)
      const actual = run(poly)
      expect(actual.log).to.eql(expected.log)
      expect(actual.results).to.eql(expected.results)
      expect(poly.toBase64.call(new Uint8Array(1), {omitPadding: 'yes'})).to.equal('AA')
      expect(poly.toBase64.call(new Uint8Array(1), {omitPadding: ''})).to.equal('AA==')
    })

    it('writes decoded bytes before throwing a SyntaxError', () => {
      const target = new Uint8Array(6).fill(9)
      expect(() => poly.setFromBase64.call(target, 'AQIDBAU!')).to.throw(SyntaxError)
      expect(Array.from(target)).to.eql([1, 2, 3, 9, 9, 9])
    })

    it('counts whitespace as read and stops when the target is full', () => {
      const target = new Uint8Array(3)
      expect(poly.setFromBase64.call(target, ' AQID BAUG')).to.eql({read: 5, written: 3})
      expect(Array.from(target)).to.eql([1, 2, 3])
      expect(poly.setFromHex.call(new Uint8Array(2), '01020304')).to.eql({read: 4, written: 2})
    })

    it('enforces lastChunkHandling', () => {
      expect(poly.fromBase64('AQ')).to.eql(new Uint8Array([1]))
      expect(() => poly.fromBase64('AQ', {lastChunkHandling: 'strict'})).to.throw(SyntaxError)
      expect(() => poly.fromBase64('AR==', {lastChunkHandling: 'strict'})).to.throw(SyntaxError)
      expect(poly.fromBase64('AR==')).to.eql(new Uint8Array([1]))
      expect(poly.fromBase64('AQID', {lastChunkHandling: 'strict'})).to.eql(new Uint8Array([1, 2, 3]))
      expect(poly.fromBase64('AQIDBA', {lastChunkHandling: 'stop-before-partial'})).to.eql(new Uint8Array([1, 2, 3]))
      expect(() => poly.fromBase64('A')).to.throw(SyntaxError)
    })

    it('rejects characters from the other alphabet and decodes the matching one', () => {
      expect(() => poly.fromBase64('+/+/', {alphabet: 'base64url'})).to.throw(SyntaxError)
      expect(() => poly.fromBase64('-_-_')).to.throw(SyntaxError)
      expect(poly.fromBase64('-_-_', {alphabet: 'base64url'})).to.eql(native.fromBase64('+/+/'))
      expect(poly.toBase64.call(new Uint8Array([251, 255, 191]), {alphabet: 'base64url'})).to.equal('-_-_')
    })

    it('is case insensitive for hex input and lowercase for hex output', () => {
      expect(poly.fromHex('0aFf')).to.eql(new Uint8Array([10, 255]))
      expect(poly.toHex.call(new Uint8Array([10, 255, 0]))).to.equal('0aff00')
      expect(() => poly.fromHex('abc')).to.throw(SyntaxError)
      expect(() => poly.fromHex('0g')).to.throw(SyntaxError)
    })
  })

  describe('receiver checks', () => {
    class Sub extends Uint8Array {}
    const invalid = () => [
      new Int8Array(2),
      new Uint8ClampedArray(2),
      new Uint16Array(2),
      new DataView(new ArrayBuffer(2)),
      [1, 2],
      {},
      Object.create(Uint8Array.prototype),
      null,
      undefined,
      'ab',
      1,
    ]

    for (const name of protoNames) {
      it(`${name} throws a TypeError for a receiver that is not a Uint8Array`, () => {
        for (const receiver of invalid()) {
          const call = impl => outcome(() => impl[name].call(receiver, 'AQ=='))
          expect(call(poly)).to.eql({error: 'TypeError'})
          expect(call(poly)).to.eql(call(native))
        }
      })

      it(`${name} accepts a Uint8Array subclass and a length tracking view`, () => {
        const buffer = new ArrayBuffer(4, {maxByteLength: 8})
        const tracking = new Uint8Array(buffer)
        buffer.resize(6)
        for (const make of [() => new Sub(4), () => tracking]) {
          const args = name.startsWith('set') ? ['0102'] : []
          const actual = outcome(() => poly[name].call(make(), ...args))
          expect(actual).to.eql(outcome(() => native[name].call(make(), ...args)))
          expect(actual.error).to.equal(undefined)
        }
      })

      it(`${name} throws a TypeError for a detached or out of bounds array`, () => {
        const detached = () => {
          const array = new Uint8Array(4)
          structuredClone(array.buffer, {transfer: [array.buffer]})
          return array
        }
        const outOfBounds = () => {
          const buffer = new ArrayBuffer(8, {maxByteLength: 16})
          const array = new Uint8Array(buffer, 4, 4)
          buffer.resize(6)
          return array
        }
        for (const make of [detached, outOfBounds]) {
          expect(outcome(() => poly[name].call(make(), 'AQ=='))).to.eql({error: 'TypeError'})
          expect(outcome(() => poly[name].call(make(), 'AQ=='))).to.eql(
            outcome(() => native[name].call(make(), 'AQ==')),
          )
        }
      })
    }

    it('ignores an own length property on the receiver', () => {
      const lengths = [
        {value: 0},
        {value: 1},
        {value: 100},
        {
          get() {
            throw new Error('own length read')
          },
        },
      ]
      for (const descriptor of lengths) {
        const make = (bytes = [0x41, 0x42, 0x43]) => {
          const array = new Uint8Array(bytes)
          Object.defineProperty(array, 'length', descriptor)
          return array
        }
        const label = `length ${descriptor.value ?? 'getter'}`
        expect(poly.toHex.call(make())).to.equal('414243')
        expect(poly.toHex.call(make()), label).to.equal(native.toHex.call(make()))
        expect(poly.toBase64.call(make()), label).to.equal(native.toBase64.call(make()))
        expect(poly.toBase64.call(make([1]), {omitPadding: true}), label).to.equal('AQ')

        for (const [name, string, options] of [
          ['setFromBase64', 'AQIDBAUG', undefined],
          ['setFromBase64', 'AQIDBAUG', {lastChunkHandling: 'strict'}],
          ['setFromBase64', 'AQIDBA!!', undefined],
          ['setFromHex', '010203040506', undefined],
          ['setFromHex', '0102zz', undefined],
        ]) {
          const expected = make([9, 9, 9, 9])
          const actual = make([9, 9, 9, 9])
          const args = options ? [string, options] : [string]
          expect(
            outcome(() => poly[name].call(actual, ...args)),
            `${label} ${name} ${string}`,
          ).to.eql(outcome(() => native[name].call(expected, ...args)))
          expect(Array.from(Uint8Array.prototype.values.call(actual))).to.eql(
            Array.from(Uint8Array.prototype.values.call(expected)),
          )
        }
      }
    })

    it('works on views with a byte offset when length is overridden', () => {
      const buffer = new ArrayBuffer(8)
      const fill = () => new Uint8Array(buffer).set([0, 1, 2, 3, 4, 5, 6, 7])
      const view = () => {
        const array = new Uint8Array(buffer, 2, 3)
        Object.defineProperty(array, 'length', {value: 50})
        return array
      }
      fill()
      expect(poly.toHex.call(view())).to.equal('020304')
      expect(poly.toBase64.call(view())).to.equal(native.toBase64.call(view()))
      expect(poly.setFromHex.call(view(), 'aabbccdd')).to.eql({read: 6, written: 3})
      expect(Array.from(new Uint8Array(buffer))).to.eql([0, 1, 0xaa, 0xbb, 0xcc, 5, 6, 7])
      expect(poly.setFromBase64.call(new Uint8Array(buffer).subarray(5), 'AQID')).to.eql({read: 4, written: 3})
      expect(Array.from(new Uint8Array(buffer))).to.eql([0, 1, 0xaa, 0xbb, 0xcc, 1, 2, 3])
    })

    it('checks for detachment after reading options', () => {
      for (const impl of [native, poly]) {
        const array = new Uint8Array(4)
        const options = {
          get alphabet() {
            structuredClone(array.buffer, {transfer: [array.buffer]})
            return 'base64'
          },
        }
        expect(outcome(() => impl.toBase64.call(array, options))).to.eql({error: 'TypeError'})
      }
    })

    it('still works after the typed array prototype is tampered with', () => {
      const typedArray = Object.getPrototypeOf(Uint8Array.prototype)
      const keys = typedArray.keys
      const tag = Object.getOwnPropertyDescriptor(typedArray, Symbol.toStringTag)
      const fresh = polyfilled()
      try {
        typedArray.keys = () => {
          throw new Error('tampered')
        }
        Object.defineProperty(typedArray, Symbol.toStringTag, {get: () => 'Uint8Array', configurable: true})
        expect(fresh.toHex.call(new Uint8Array([1]))).to.equal('01')
        expect(() => fresh.toHex.call({})).to.throw(TypeError)
      } finally {
        typedArray.keys = keys
        Object.defineProperty(typedArray, Symbol.toStringTag, tag)
      }
    })
  })
})
