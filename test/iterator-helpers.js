import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/iterator-helpers.ts'

// eslint-disable-next-line i18n-text/no-en
describe('Iterator helpers', () => {
  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  it('isSupported returns true when Iterator is a function (native support)', () => {
    // Native Iterator in Chromium is a function, not an object.
    // Simulate this by temporarily replacing globalThis.Iterator with a function.
    const original = globalThis.Iterator
    try {
      apply() // ensure polyfill is applied first so prototype methods exist
      const proto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))
      // Create a function-based Iterator with a `from` method, like native Chromium
      globalThis.Iterator = function Iterator() {}
      globalThis.Iterator.from = function from() {}
      // Assign all required methods to the iterator prototype
      for (const method of [
        'map',
        'filter',
        'take',
        'drop',
        'flatMap',
        'reduce',
        'toArray',
        'forEach',
        'some',
        'every',
        'find',
      ]) {
        if (!(method in proto)) {
          proto[method] = function () {}
        }
      }
      expect(isSupported()).to.equal(true)
    } finally {
      globalThis.Iterator = original
    }
  })

  it('installs an Iterator with a prototype when there is no global Iterator', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Iterator')
    try {
      delete globalThis.Iterator
      apply()
      const proto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))
      expect(globalThis.Iterator.prototype === proto).to.equal(true)
      expect('map' in globalThis.Iterator.prototype).to.equal(true)
      const result = globalThis.Iterator.prototype.map.call([1, 2][Symbol.iterator](), x => x * 2).toArray()
      expect(JSON.stringify(result) === '[2,4]').to.equal(true)
    } finally {
      if (original) {
        Object.defineProperty(globalThis, 'Iterator', original)
      } else {
        delete globalThis.Iterator
      }
    }
  })

  // Helper to create an iterator from an array
  function* arrayIterator(arr) {
    for (const item of arr) {
      yield item
    }
  }

  describe('map', () => {
    beforeEach(() => apply())

    it('maps values', () => {
      const iter = arrayIterator([1, 2, 3])
      const mapped = iter.map(x => x * 2)
      expect([...mapped]).to.eql([2, 4, 6])
    })

    it('passes index to mapper', () => {
      const iter = arrayIterator(['a', 'b', 'c'])
      const mapped = iter.map((x, i) => `${i}:${x}`)
      expect([...mapped]).to.eql(['0:a', '1:b', '2:c'])
    })
  })

  describe('filter', () => {
    beforeEach(() => apply())

    it('filters values', () => {
      const iter = arrayIterator([1, 2, 3, 4, 5])
      const filtered = iter.filter(x => x % 2 === 0)
      expect([...filtered]).to.eql([2, 4])
    })

    it('passes index to predicate', () => {
      const iter = arrayIterator(['a', 'b', 'c', 'd'])
      const filtered = iter.filter((_, i) => i % 2 === 0)
      expect([...filtered]).to.eql(['a', 'c'])
    })
  })

  describe('take', () => {
    beforeEach(() => apply())

    it('takes first n values', () => {
      const iter = arrayIterator([1, 2, 3, 4, 5])
      const taken = iter.take(3)
      expect([...taken]).to.eql([1, 2, 3])
    })

    it('handles taking more than available', () => {
      const iter = arrayIterator([1, 2])
      const taken = iter.take(5)
      expect([...taken]).to.eql([1, 2])
    })
  })

  describe('drop', () => {
    beforeEach(() => apply())

    it('drops first n values', () => {
      const iter = arrayIterator([1, 2, 3, 4, 5])
      const dropped = iter.drop(2)
      expect([...dropped]).to.eql([3, 4, 5])
    })

    it('handles dropping more than available', () => {
      const iter = arrayIterator([1, 2])
      const dropped = iter.drop(5)
      expect([...dropped]).to.eql([])
    })
  })

  describe('flatMap', () => {
    beforeEach(() => apply())

    it('flattens mapped values', () => {
      const iter = arrayIterator([1, 2, 3])
      const flatMapped = iter.flatMap(x => [x, x * 2])
      expect([...flatMapped]).to.eql([1, 2, 2, 4, 3, 6])
    })

    it('handles empty results', () => {
      const iter = arrayIterator([1, 2, 3])
      const flatMapped = iter.flatMap(x => (x % 2 === 0 ? [x] : []))
      expect([...flatMapped]).to.eql([2])
    })
  })

  describe('reduce', () => {
    beforeEach(() => apply())

    it('reduces with initial value', () => {
      const iter = arrayIterator([1, 2, 3, 4])
      const sum = iter.reduce((acc, x) => acc + x, 0)
      expect(sum).to.equal(10)
    })

    it('reduces without initial value uses first element as accumulator', () => {
      const iter = arrayIterator([1, 2, 3, 4])
      const calls = []
      iter.reduce((acc, x, i) => {
        calls.push({acc, x, index: i})
        return acc + x
      })
      // First element (1) is used as accumulator; reducer is called starting at index 1
      expect(calls).to.eql([
        {acc: 1, x: 2, index: 1},
        {acc: 3, x: 3, index: 2},
        {acc: 6, x: 4, index: 3},
      ])
    })

    it('reduces without initial value returns correct sum', () => {
      const iter = arrayIterator([1, 2, 3, 4])
      const sum = iter.reduce((acc, x) => acc + x)
      expect(sum).to.equal(10)
    })

    it('throws on empty iterator without initial value', () => {
      const iter = arrayIterator([])
      expect(() => iter.reduce((acc, x) => acc + x)).to.throw(TypeError)
    })

    it('treats explicit undefined as a provided initial value', () => {
      const iter = arrayIterator([1, 2, 3])
      const calls = []
      iter.reduce((acc, x, i) => {
        calls.push({acc, x, index: i})
        return x
      }, undefined)
      // undefined is the initial accumulator; reducer is called starting at index 0
      expect(calls[0]).to.eql({acc: undefined, x: 1, index: 0})
      expect(calls).to.have.lengthOf(3)
    })
  })

  describe('toArray', () => {
    beforeEach(() => apply())

    it('converts iterator to array', () => {
      const iter = arrayIterator([1, 2, 3])
      expect(iter.toArray()).to.eql([1, 2, 3])
    })

    it('handles empty iterator', () => {
      const iter = arrayIterator([])
      expect(iter.toArray()).to.eql([])
    })
  })

  describe('forEach', () => {
    beforeEach(() => apply())

    it('calls callback for each value', () => {
      const iter = arrayIterator([1, 2, 3])
      const results = []
      // eslint-disable-next-line github/array-foreach
      iter.forEach((x, i) => results.push({value: x, index: i}))
      expect(results).to.eql([
        {value: 1, index: 0},
        {value: 2, index: 1},
        {value: 3, index: 2},
      ])
    })
  })

  describe('some', () => {
    beforeEach(() => apply())

    it('returns true if any value matches', () => {
      const iter = arrayIterator([1, 2, 3, 4])
      expect(iter.some(x => x > 3)).to.be.true
    })

    it('returns false if no value matches', () => {
      const iter = arrayIterator([1, 2, 3])
      expect(iter.some(x => x > 5)).to.be.false
    })
  })

  describe('every', () => {
    beforeEach(() => apply())

    it('returns true if all values match', () => {
      const iter = arrayIterator([2, 4, 6])
      expect(iter.every(x => x % 2 === 0)).to.be.true
    })

    it('returns false if any value does not match', () => {
      const iter = arrayIterator([2, 3, 4])
      expect(iter.every(x => x % 2 === 0)).to.be.false
    })
  })

  describe('find', () => {
    beforeEach(() => apply())

    it('returns first matching value', () => {
      const iter = arrayIterator([1, 2, 3, 4])
      expect(iter.find(x => x > 2)).to.equal(3)
    })

    it('returns undefined if no match', () => {
      const iter = arrayIterator([1, 2, 3])
      expect(iter.find(x => x > 5)).to.be.undefined
    })
  })

  describe('Iterator.from', () => {
    beforeEach(() => apply())

    it('converts iterable to iterator', () => {
      const IteratorConstructor = globalThis.Iterator
      if (!IteratorConstructor?.from) {
        // Skip if Iterator.from is not available after polyfill
        return
      }
      const iter = IteratorConstructor.from([1, 2, 3])
      expect([...iter]).to.eql([1, 2, 3])
    })

    it('returns iterator as-is', () => {
      const IteratorConstructor = globalThis.Iterator
      if (!IteratorConstructor?.from) {
        // Skip if Iterator.from is not available after polyfill
        return
      }
      const original = arrayIterator([1, 2, 3])
      const iter = IteratorConstructor.from(original)
      expect(iter).to.equal(original)
    })

    it('handles primitive iterable strings', () => {
      const IteratorConstructor = globalThis.Iterator
      if (!IteratorConstructor?.from) {
        // Skip if Iterator.from is not available after polyfill
        return
      }
      const iter = IteratorConstructor.from('abc')
      expect([...iter]).to.eql(['a', 'b', 'c'])
    })
  })

  describe('Iterator.from (polyfill implementation)', () => {
    // Native Iterator.from is removed so apply() installs the polyfilled one.
    let nativeFrom
    let from
    before(() => {
      nativeFrom = Object.getOwnPropertyDescriptor(globalThis.Iterator, 'from')
      delete globalThis.Iterator.from
      apply()
      from = globalThis.Iterator.from
      expect(from).to.be.a('function')
    })
    after(() => {
      if (nativeFrom) {
        Object.defineProperty(globalThis.Iterator, 'from', nativeFrom)
      } else {
        delete globalThis.Iterator.from
      }
    })

    it('wraps a bare {next} object and calls next with the original receiver', () => {
      const thisValues = []
      let i = 0
      const bare = {
        next() {
          thisValues.push(this)
          return i < 3 ? {done: false, value: i++} : {done: true, value: undefined}
        },
      }
      const wrapped = from(bare)
      expect(wrapped).to.not.equal(bare)
      const iteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))
      expect(iteratorPrototype.isPrototypeOf(wrapped)).to.equal(true)
      expect(wrapped.map(x => x * 2).toArray()).to.eql([0, 2, 4])
      expect(thisValues.length).to.be.greaterThan(0)
      for (const t of thisValues) expect(t).to.equal(bare)
    })

    it('does not throw for a bare {next} object that is immediately done', () => {
      expect(from({next: () => ({done: true})}).toArray()).to.eql([])
    })

    it('wraps a bare iterator returned from Symbol.iterator', () => {
      const bare = {
        next() {
          return {done: true, value: undefined}
        },
      }
      const wrapped = from({[Symbol.iterator]: () => bare})
      expect(wrapped).to.not.equal(bare)
      expect(wrapped.toArray()).to.eql([])
    })

    it('returns iterators inheriting from Iterator.prototype with the same identity', () => {
      const arrayIter = [1, 2][Symbol.iterator]()
      expect(from(arrayIter)).to.equal(arrayIter)
      const gen = arrayIterator([1])
      expect(from(gen)).to.equal(gen)
    })

    it('forwards return() to the underlying return when present', () => {
      const bare = {
        calls: 0,
        next: () => ({done: false, value: 1}),
        return() {
          this.calls++
          return {done: true, value: 'underlying'}
        },
      }
      const wrapped = from(bare)
      expect(wrapped.return()).to.eql({done: true, value: 'underlying'})
      expect(bare.calls).to.equal(1)
    })

    it('returns {value: undefined, done: true} from return() when the underlying has none', () => {
      const wrapped = from({next: () => ({done: false, value: 1})})
      expect(wrapped.return()).to.eql({value: undefined, done: true})
    })

    it('iterates strings', () => {
      expect(from('ab').toArray()).to.eql(['a', 'b'])
    })

    it('next uses its receiver rather than the wrapper it was read from', () => {
      const counter = () => {
        const source = {
          calls: 0,
          next() {
            this.calls++
            return {done: false, value: this.calls}
          },
        }
        return source
      }
      const sourceA = counter()
      const sourceB = counter()
      const a = from(sourceA)
      const b = from(sourceB)
      expect(a.next.call(b)).to.eql({done: false, value: 1})
      expect(sourceA.calls).to.equal(0)
      expect(sourceB.calls).to.equal(1)
    })

    it('next throws TypeError when the receiver is not a wrapper', () => {
      const wrapped = from({next: () => ({done: false, value: 1})})
      expect(() => wrapped.next.call({})).to.throw(TypeError)
      const {next} = wrapped
      expect(() => next()).to.throw(TypeError)
    })

    it('return uses its receiver rather than the wrapper it was read from', () => {
      const makeSource = () => ({
        calls: 0,
        next: () => ({done: false, value: 1}),
        return() {
          this.calls++
          return {done: true, value: undefined}
        },
      })
      const sourceA = makeSource()
      const sourceB = makeSource()
      const a = from(sourceA)
      const b = from(sourceB)
      a.return.call(b)
      expect(sourceA.calls).to.equal(0)
      expect(sourceB.calls).to.equal(1)
    })

    it('return throws TypeError when the receiver is not a wrapper', () => {
      const wrapped = from({next: () => ({done: false, value: 1})})
      expect(() => wrapped.return.call({})).to.throw(TypeError)
      const {return: ret} = wrapped
      expect(() => ret()).to.throw(TypeError)
    })

    it('shares next and return across wrappers via the prototype', () => {
      const a = from({next: () => ({done: true})})
      const b = from({next: () => ({done: true})})
      expect(a.next).to.equal(b.next)
      expect(a.return).to.equal(b.return)
      expect(Object.prototype.hasOwnProperty.call(a, 'next')).to.equal(false)
    })

    it('throws TypeError for non-object, non-string values', () => {
      expect(() => from(5)).to.throw(TypeError)
      expect(() => from(null)).to.throw(TypeError)
      expect(() => from(undefined)).to.throw(TypeError)
    })
  })

  describe('chaining', () => {
    beforeEach(() => apply())

    it('chains multiple operations', () => {
      const iter = arrayIterator([1, 2, 3, 4, 5, 6])
      const result = iter
        .filter(x => x % 2 === 0)
        .map(x => x * 2)
        .take(2)
        .toArray()
      expect(result).to.eql([4, 8])
    })
  })
})
