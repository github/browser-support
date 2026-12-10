import {expect} from 'chai'
import {
  apply,
  isPolyfilled,
  isSupported,
  union,
  intersection,
  difference,
  symmetricDifference,
  isSubsetOf,
  isSupersetOf,
  isDisjointFrom,
} from '../src/set-methods.ts'

// eslint-disable-next-line i18n-text/no-en
describe('Set methods', () => {
  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  describe('union', () => {
    it('returns a new Set with elements from both sets', () => {
      const a = new Set([1, 2, 3])
      const b = new Set([3, 4, 5])
      const result = union.call(a, b)
      expect(result).to.be.instanceof(Set)
      expect([...result].sort()).to.eql([1, 2, 3, 4, 5])
    })

    it('handles empty sets', () => {
      const a = new Set([1, 2])
      const result = union.call(a, new Set())
      expect([...result].sort()).to.eql([1, 2])
    })
  })

  describe('intersection', () => {
    it('returns a new Set with elements in both sets', () => {
      const a = new Set([1, 2, 3])
      const b = new Set([2, 3, 4])
      const result = intersection.call(a, b)
      expect(result).to.be.instanceof(Set)
      expect([...result].sort()).to.eql([2, 3])
    })

    it('iterates this in order when this is not larger than other', () => {
      const result = intersection.call(new Set([1, 2, 3]), new Set([3, 2]))
      expect([...result]).to.eql([3, 2])
      expect([...intersection.call(new Set([1, 2, 3]), new Set([3, 2, 1]))]).to.eql([1, 2, 3])
    })

    it('iterates other in order when this is larger than other', () => {
      const result = intersection.call(new Set([3, 2]), new Set([1, 2, 3]))
      expect([...result]).to.eql([3, 2])
      expect([...intersection.call(new Set([1, 2, 3, 4]), new Set([4, 1]))]).to.eql([4, 1])
    })

    it('does not add duplicates when other yields repeated keys', () => {
      const other = {size: 1, has: () => true, keys: () => [2, 2][Symbol.iterator]()}
      expect([...intersection.call(new Set([1, 2, 3]), other)]).to.eql([2])
    })

    it('returns empty set when no common elements', () => {
      const a = new Set([1, 2])
      const b = new Set([3, 4])
      const result = intersection.call(a, b)
      expect(result.size).to.equal(0)
    })
  })

  describe('difference', () => {
    it('returns a new Set with elements in this but not other', () => {
      const a = new Set([1, 2, 3])
      const b = new Set([2, 3, 4])
      const result = difference.call(a, b)
      expect(result).to.be.instanceof(Set)
      expect([...result]).to.eql([1])
    })

    it('returns a copy of this when no overlap', () => {
      const a = new Set([1, 2])
      const b = new Set([3, 4])
      const result = difference.call(a, b)
      expect([...result].sort()).to.eql([1, 2])
    })
  })

  describe('symmetricDifference', () => {
    it('returns elements in one set but not both', () => {
      const a = new Set([1, 2, 3])
      const b = new Set([2, 3, 4])
      const result = symmetricDifference.call(a, b)
      expect(result).to.be.instanceof(Set)
      expect([...result].sort()).to.eql([1, 4])
    })

    it('returns empty set for identical sets', () => {
      const a = new Set([1, 2])
      const result = symmetricDifference.call(a, new Set([1, 2]))
      expect(result.size).to.equal(0)
    })
  })

  describe('isSubsetOf', () => {
    it('returns true when all elements are in the other set', () => {
      const a = new Set([1, 2])
      const b = new Set([1, 2, 3])
      expect(isSubsetOf.call(a, b)).to.equal(true)
    })

    it('returns false when some elements are not in the other set', () => {
      const a = new Set([1, 2, 4])
      const b = new Set([1, 2, 3])
      expect(isSubsetOf.call(a, b)).to.equal(false)
    })

    it('returns true for empty set', () => {
      const a = new Set()
      const b = new Set([1, 2])
      expect(isSubsetOf.call(a, b)).to.equal(true)
    })
  })

  describe('isSupersetOf', () => {
    it('returns true when this set contains all elements of other', () => {
      const a = new Set([1, 2, 3])
      const b = new Set([1, 2])
      expect(isSupersetOf.call(a, b)).to.equal(true)
    })

    it('returns false when other has elements not in this', () => {
      const a = new Set([1, 2])
      const b = new Set([1, 2, 3])
      expect(isSupersetOf.call(a, b)).to.equal(false)
    })

    it('returns true when other is empty', () => {
      const a = new Set([1, 2])
      expect(isSupersetOf.call(a, new Set())).to.equal(true)
    })
  })

  describe('isDisjointFrom', () => {
    it('returns true when sets have no common elements', () => {
      const a = new Set([1, 2])
      const b = new Set([3, 4])
      expect(isDisjointFrom.call(a, b)).to.equal(true)
    })

    it('returns false when sets share elements', () => {
      const a = new Set([1, 2, 3])
      const b = new Set([3, 4])
      expect(isDisjointFrom.call(a, b)).to.equal(false)
    })

    it('returns true when either set is empty', () => {
      const a = new Set([1, 2])
      expect(isDisjointFrom.call(a, new Set())).to.equal(true)
    })
  })

  describe('spec conformance', () => {
    const polyfills = {union, intersection, difference, symmetricDifference, isSubsetOf, isSupersetOf, isDisjointFrom}
    const native = name => (isSupported() ? Set.prototype[name] : undefined)
    const errorName = fn => {
      try {
        fn()
      } catch (error) {
        return error.name
      }
      return 'none'
    }
    // keys() returns an iterator that has `next` but is not iterable, and records whether it was closed.
    const nextOnly = (values, log = []) => ({
      size: values.length,
      has: value => values.includes(value),
      keys: () => {
        let index = 0
        return {
          next: () => (index < values.length ? {done: false, value: values[index++]} : {done: true}),
          return: () => {
            log.push('return')
            return {}
          },
        }
      },
    })

    it('adds duplicate keys from other idempotently in symmetricDifference', () => {
      const other = {size: 1, has: () => true, keys: () => [1, 1][Symbol.iterator]()}
      expect([...symmetricDifference.call(new Set([1]), other)]).to.eql([])
      expect([...symmetricDifference.call(new Set([2]), other)]).to.eql([2, 1])
      expect([...native('symmetricDifference').call(new Set([1]), other)]).to.eql([])
    })

    it('iterates keys with only a next method', () => {
      expect([...union.call(new Set([1]), nextOnly([2, 3]))]).to.eql([1, 2, 3])
      expect([...difference.call(new Set([1, 2, 3]), nextOnly([2]))]).to.eql([1, 3])
      expect(isSupersetOf.call(new Set([1, 2]), nextOnly([1]))).to.equal(true)
    })

    it('rejects invalid set-likes like native, before doing other work', () => {
      const valid = {size: 1, has: () => true, keys: () => [][Symbol.iterator]()}
      const invalid = {
        'non-object': 1,
        'NaN size': {...valid, size: NaN},
        'negative size': {...valid, size: -1},
        'non-callable has': {...valid, has: 1},
        'non-callable keys': {...valid, keys: 1},
      }
      for (const [name, fn] of Object.entries(polyfills)) {
        for (const [label, other] of Object.entries(invalid)) {
          const actual = errorName(() => fn.call(new Set([1]), other))
          expect(actual, `${name} with ${label}`).to.equal(label === 'negative size' ? 'RangeError' : 'TypeError')
          if (native(name)) expect(actual).to.equal(errorName(() => native(name).call(new Set([1]), other)))
        }
        expect(
          errorName(() => fn.call({size: 0}, valid)),
          `${name} with non-Set this`,
        ).to.equal('TypeError')
      }
    })

    it('closes the keys iterator when returning early', () => {
      for (const [fn, a, b] of [
        [isSupersetOf, [1, 3], [2, 4]],
        [isDisjointFrom, [1, 2, 3], [3, 4]],
      ]) {
        const log = []
        const other = nextOnly(b, log)
        expect(fn.call(new Set(a), other)).to.equal(false)
        expect(log).to.eql(['return'])
      }
    })

    it('normalizes -0 keys from other to +0', () => {
      const result = union.call(new Set(), nextOnly([-0]))
      expect(Object.is([...result][0], 0)).to.equal(true)
    })

    it('installs methods as non-enumerable, writable, configurable via apply', () => {
      const saved = Object.entries(polyfills).map(([name]) => [
        name,
        Object.getOwnPropertyDescriptor(Set.prototype, name),
      ])
      try {
        for (const [name] of saved) delete Set.prototype[name]
        expect(isSupported()).to.equal(false)
        apply()
        expect(isPolyfilled()).to.equal(true)
        for (const [name, fn] of Object.entries(polyfills)) {
          expect(Object.getOwnPropertyDescriptor(Set.prototype, name)).to.eql({
            value: fn,
            writable: true,
            enumerable: false,
            configurable: true,
          })
          expect(fn.length).to.equal(1)
        }
      } finally {
        for (const [name, descriptor] of saved) {
          if (descriptor) Object.defineProperty(Set.prototype, name, descriptor)
          else delete Set.prototype[name]
        }
      }
    })
  })
})
