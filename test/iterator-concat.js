import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/iterator-concat.ts'

const nativeDescriptor = Object.getOwnPropertyDescriptor(Iterator, 'concat')
const nativeConcat = nativeDescriptor.value

function restore() {
  if (nativeDescriptor) {
    Object.defineProperty(Iterator, 'concat', nativeDescriptor)
  } else {
    delete Iterator.concat
  }
}

function polyfilledConcat() {
  delete Iterator.concat
  apply()
  return Iterator.concat
}

function logged(name, values, log, {withReturn = true} = {}) {
  return {
    get [Symbol.iterator]() {
      log.push(`get ${name}`)
      return function () {
        log.push(`open ${name}`)
        let i = 0
        const iterator = {
          get next() {
            log.push(`get next ${name}`)
            return function () {
              log.push(`next ${name}`)
              return i < values.length ? {value: values[i++], done: false} : {value: undefined, done: true}
            }
          },
        }
        if (withReturn) {
          iterator.return = function () {
            log.push(`return ${name}`)
            return {}
          }
        }
        return iterator
      }
    },
  }
}

function outcome(fn) {
  try {
    return fn()
  } catch (error) {
    return `threw ${error.constructor.name}`
  }
}

const scenarios = {
  'eagerly reads @@iterator and defers opening': concat => {
    const log = []
    const it = concat(logged('a', [1], log), logged('b', [2], log))
    log.push('created')
    const values = []
    for (const value of it) values.push(value)
    return [log, values]
  },
  'closes the active inner iterator on return()': concat => {
    const log = []
    const it = concat(logged('a', [1, 2], log), logged('b', [3], log))
    const results = [it.next(), it.return(), it.next(), it.return()]
    return [log, results]
  },
  'return() before the first next() opens nothing': concat => {
    const log = []
    const it = concat(logged('a', [1], log))
    const results = [it.return(), it.next()]
    return [log, results]
  },
  'return() after exhaustion does not close anything': concat => {
    const log = []
    const it = concat(logged('a', [1], log))
    const results = [it.next(), it.next(), it.return()]
    return [log, results]
  },
  'return() tolerates inner iterators without return': concat => {
    const log = []
    const it = concat(logged('a', [1, 2], log, {withReturn: false}))
    return [log, [it.next(), it.return(), it.next()]]
  },
  'return() propagates an error thrown by the inner return': concat => {
    const iterable = {
      [Symbol.iterator]: () => ({
        next: () => ({value: 1, done: false}),
        return() {
          throw new RangeError('inner')
        },
      }),
    }
    const it = concat(iterable)
    it.next()
    const first = outcome(() => it.return())
    return [first, it.next()]
  },
  'return() requires an object from inner return': concat => {
    const iterable = {
      [Symbol.iterator]: () => ({next: () => ({value: 1, done: false}), return: () => 1}),
    }
    const it = concat(iterable)
    it.next()
    return [outcome(() => it.return()), it.next()]
  },
  'does not forward the inner result object': concat => {
    const result = {value: 1, done: false, extra: true}
    const it = concat({[Symbol.iterator]: () => ({next: () => result})})
    const out = it.next()
    return [out === result, Object.keys(out)]
  },
  'reads done before value and skips value when done': concat => {
    const log = []
    const result = {
      get done() {
        log.push('done')
        return log.length > 2
      },
      get value() {
        log.push('value')
        return 1
      },
    }
    const it = concat({[Symbol.iterator]: () => ({next: () => result})})
    return [it.next(), it.next(), log]
  },
  'reads next once per inner iterator': concat => {
    const log = []
    const it = concat(logged('a', [1, 2, 3], log))
    it.toArray()
    return log
  },
  'handles no arguments': concat => [Array.from(concat())],
  'accepts the same iterable repeatedly': concat => {
    const array = [1, 2]
    return [Array.from(concat(array, array))]
  },
  'rejects primitives': concat => [outcome(() => concat('ab')), outcome(() => concat([1], 1))],
  'rejects objects without @@iterator': concat => [outcome(() => concat({})), outcome(() => concat(null))],
  'rejects a non-callable @@iterator': concat => outcome(() => concat({[Symbol.iterator]: 1})),
  'validates all items before reading any': concat => {
    const log = []
    const out = outcome(() => concat(logged('a', [1], log), 1))
    return [out, log]
  },
  'throws when @@iterator returns a non-object': concat => {
    const it = concat({[Symbol.iterator]: () => 1})
    return outcome(() => it.next())
  },
  'throws when next returns a non-object': concat => {
    const it = concat({[Symbol.iterator]: () => ({next: () => 1})})
    return [outcome(() => it.next()), it.next()]
  },
  'throws on re-entrant next()': concat => {
    const iterable = {
      [Symbol.iterator]: () => ({
        next() {
          return outcome(() => it.next()) === 'threw TypeError' ? {value: 'blocked', done: false} : {done: true}
        },
      }),
    }
    const it = concat(iterable)
    return it.next()
  },
  'throws on re-entrant return()': concat => {
    const iterable = {
      [Symbol.iterator]: () => ({
        next() {
          return {value: outcome(() => it.return()), done: false}
        },
      }),
    }
    const it = concat(iterable)
    return it.next()
  },
  'calls @@iterator and return without using their own call property': concat => {
    const log = []
    const bare = fn => Object.setPrototypeOf(fn, null)
    const shadowed = fn => Object.defineProperty(fn, 'call', {value: () => 'shadowed'})
    const results = []
    for (const wrap of [bare, shadowed]) {
      const iterable = {
        [Symbol.iterator]: wrap(function () {
          log.push('open')
          return {
            next: () => ({value: 1, done: false}),
            return: wrap(function () {
              log.push('return')
              return {}
            }),
          }
        }),
      }
      const it = concat(iterable)
      results.push(it.next(), it.return())
    }
    return [results, log]
  },
  'treats an inner null return as absent': concat => {
    const it = concat({[Symbol.iterator]: () => ({next: () => ({value: 1, done: false}), return: null})})
    it.next()
    return it.return()
  },
}

describe('Iterator.concat', () => {
  afterEach(restore)

  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  it('leaves a native implementation alone', () => {
    expect(isSupported()).to.equal(true)
    expect(isPolyfilled()).to.equal(false)
    apply()
    expect(Iterator.concat === nativeConcat).to.equal(true)
  })

  it('installs when missing', () => {
    delete Iterator.concat
    expect(isSupported()).to.equal(false)
    expect(isPolyfilled()).to.equal(false)
    apply()
    expect(isSupported()).to.equal(true)
    expect(isPolyfilled()).to.equal(true)
    expect(Iterator.concat === nativeConcat).to.equal(false)
  })

  it('does nothing when Iterator is absent', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Iterator')
    try {
      delete globalThis.Iterator
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      expect(() => apply()).to.not.throw()
      expect('Iterator' in globalThis).to.equal(false)
    } finally {
      Object.defineProperty(globalThis, 'Iterator', original)
    }
  })

  it('installs with the same descriptor, name and length as native', () => {
    const concat = polyfilledConcat()
    const {value, ...flags} = Object.getOwnPropertyDescriptor(Iterator, 'concat')
    const {value: nativeValue, ...nativeFlags} = nativeDescriptor
    expect(flags).to.eql(nativeFlags)
    expect(value).to.equal(concat)
    expect(concat.name).to.equal(nativeValue.name)
    expect(concat.length).to.equal(nativeValue.length)
    expect(() => new concat()).to.throw(TypeError)
    expect('prototype' in concat).to.equal('prototype' in nativeValue)
  })

  it('returns iterators shaped like native Iterator Helpers', () => {
    const concat = polyfilledConcat()
    const it = concat([1], [2])
    const proto = Object.getPrototypeOf(it)
    const nativeProto = Object.getPrototypeOf(nativeConcat([1]))
    expect(Object.getPrototypeOf(proto) === Iterator.prototype).to.equal(true)
    expect(Reflect.ownKeys(proto).map(String)).to.eql(Reflect.ownKeys(nativeProto).map(String))
    for (const key of Reflect.ownKeys(nativeProto)) {
      const {value, ...flags} = Object.getOwnPropertyDescriptor(proto, key)
      const {value: nativeValue, ...nativeFlags} = Object.getOwnPropertyDescriptor(nativeProto, key)
      expect(flags, String(key)).to.eql(nativeFlags)
      if (typeof nativeValue === 'function') {
        expect(value.name).to.equal(nativeValue.name)
        expect(value.length).to.equal(nativeValue.length)
      } else {
        expect(value).to.equal(nativeValue)
      }
    }
    expect(Object.prototype.toString.call(it)).to.equal('[object Iterator Helper]')
    expect(it instanceof Iterator).to.equal(true)
    expect(Array.from(it)).to.eql([1, 2])
    expect(it[Symbol.iterator]() === it).to.equal(true)
  })

  it('supports chaining Iterator helpers', () => {
    const concat = polyfilledConcat()
    expect(
      concat([1, 2], new Set([3]))
        .map(value => value * 2)
        .toArray(),
    ).to.eql([2, 4, 6])
  })

  it('rejects helper methods called on other receivers', () => {
    const concat = polyfilledConcat()
    const proto = Object.getPrototypeOf(concat())
    for (const receiver of [{}, undefined, 1, [][Symbol.iterator]()]) {
      expect(() => proto.next.call(receiver)).to.throw(TypeError)
      expect(() => proto.return.call(receiver)).to.throw(TypeError)
    }
  })

  // V8 closes the inner iterator when its next() throws; the specification (and this polyfill) does not.
  it('finishes after an inner next throws, without closing it', () => {
    const log = []
    const it = polyfilledConcat()({
      [Symbol.iterator]: () => ({
        next() {
          throw new RangeError('boom')
        },
        return() {
          log.push('return')
          return {}
        },
      }),
    })
    expect(() => it.next()).to.throw(RangeError)
    expect(it.next()).to.eql({value: undefined, done: true})
    expect(log).to.eql([])
  })

  for (const [name, scenario] of Object.entries(scenarios)) {
    it(`matches native: ${name}`, () => {
      const expected = scenario(nativeConcat)
      const actual = scenario(polyfilledConcat())
      expect(actual).to.eql(expected)
    })
  }
})
