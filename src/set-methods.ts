// Set-like interface per TC39 spec: must have has, keys, and size
interface SetLike<T> {
  has(value: T): boolean
  keys(): IterableIterator<T>
  readonly size: number
}

interface SetRecord<T> {
  size: number
  has: (value: T) => boolean
  keys: () => unknown
}

// Spec GetSetRecord, plus the RequireInternalSlot check on `this` that every method performs first.
function getSetRecord<T>(self: Set<T>, other: SetLike<T>): SetRecord<T> {
  Object.getOwnPropertyDescriptor(Set.prototype, 'size')!.get!.call(self)
  if (other === null || (typeof other !== 'object' && typeof other !== 'function')) {
    throw new TypeError('The "other" argument must be an object')
  }
  // Unary plus is ToNumber: unlike Number(), it throws for BigInt and Symbol.
  const numSize = +other.size
  if (Number.isNaN(numSize)) throw new TypeError('The "size" property must be a number')
  const size = Math.trunc(numSize)
  if (size < 0) throw new RangeError('The "size" property must not be negative')
  const has = other.has
  if (typeof has !== 'function') throw new TypeError('The "has" property must be a function')
  const keys = other.keys
  if (typeof keys !== 'function') throw new TypeError('The "keys" property must be a function')
  return {size, has: value => Boolean(has.call(other, value)), keys: () => keys.call(other)}
}

// Walks other.keys() with only `next` (no Symbol.iterator). When `visit` returns true the walk stops and the
// iterator is closed; the return value reports whether that happened.
function someKey<T>(record: SetRecord<T>, visit: (value: T) => boolean): boolean {
  const iterator = record.keys() as Iterator<T>
  if (iterator === null || (typeof iterator !== 'object' && typeof iterator !== 'function')) {
    throw new TypeError('The "keys" method must return an object')
  }
  const next = iterator.next
  if (typeof next !== 'function') throw new TypeError('The iterator "next" property must be a function')
  for (;;) {
    const step = next.call(iterator)
    if (step === null || (typeof step !== 'object' && typeof step !== 'function')) {
      throw new TypeError('The iterator result must be an object')
    }
    if (step.done) return false
    // Spec CanonicalizeKeyedCollectionKey: -0 becomes +0.
    const value = step.value === 0 ? (0 as T) : step.value
    if (visit(value)) {
      const close = iterator.return
      if (close != null) {
        if (typeof close !== 'function') throw new TypeError('The iterator "return" property must be a function')
        const closed: unknown = close.call(iterator)
        if (closed === null || (typeof closed !== 'object' && typeof closed !== 'function')) {
          throw new TypeError('The iterator "return" result must be an object')
        }
      }
      return true
    }
  }
}

/*#__PURE__*/
export function union<T>(this: Set<T>, other: SetLike<T>): Set<T> {
  const record = getSetRecord(this, other)
  const result = new Set<T>(this)
  someKey(record, value => {
    result.add(value)
    return false
  })
  return result
}

/*#__PURE__*/
export function intersection<T>(this: Set<T>, other: SetLike<T>): Set<T> {
  const record = getSetRecord(this, other)
  const result = new Set<T>()
  if (this.size <= record.size) {
    for (const value of this) {
      if (record.has(value)) {
        result.add(value)
      }
    }
  } else {
    someKey(record, value => {
      if (this.has(value)) {
        result.add(value)
      }
      return false
    })
  }
  return result
}

/*#__PURE__*/
export function difference<T>(this: Set<T>, other: SetLike<T>): Set<T> {
  const record = getSetRecord(this, other)
  const result = new Set<T>(this)
  if (this.size <= record.size) {
    for (const value of this) {
      if (record.has(value)) {
        result.delete(value)
      }
    }
  } else {
    someKey(record, value => {
      result.delete(value)
      return false
    })
  }
  return result
}

/*#__PURE__*/
export function symmetricDifference<T>(this: Set<T>, other: SetLike<T>): Set<T> {
  const record = getSetRecord(this, other)
  const result = new Set<T>(this)
  someKey(record, value => {
    if (this.has(value)) {
      result.delete(value)
    } else {
      result.add(value)
    }
    return false
  })
  return result
}

/*#__PURE__*/
export function isSubsetOf<T>(this: Set<T>, other: SetLike<T>): boolean {
  const record = getSetRecord(this, other)
  if (this.size > record.size) return false
  for (const value of this) {
    if (!record.has(value)) {
      return false
    }
  }
  return true
}

/*#__PURE__*/
export function isSupersetOf<T>(this: Set<T>, other: SetLike<T>): boolean {
  const record = getSetRecord(this, other)
  if (this.size < record.size) return false
  return !someKey(record, value => !this.has(value))
}

/*#__PURE__*/
export function isDisjointFrom<T>(this: Set<T>, other: SetLike<T>): boolean {
  const record = getSetRecord(this, other)
  if (this.size <= record.size) {
    for (const value of this) {
      if (record.has(value)) {
        return false
      }
    }
    return true
  }
  return !someKey(record, value => this.has(value))
}

/*#__PURE__*/
export function isSupported(): boolean {
  return (
    'union' in Set.prototype &&
    'intersection' in Set.prototype &&
    'difference' in Set.prototype &&
    'symmetricDifference' in Set.prototype &&
    'isSubsetOf' in Set.prototype &&
    'isSupersetOf' in Set.prototype &&
    'isDisjointFrom' in Set.prototype
  )
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  const proto = Set.prototype as unknown as Record<string, unknown>
  return (
    'union' in Set.prototype &&
    proto['union'] === union &&
    proto['intersection'] === intersection &&
    proto['difference'] === difference &&
    proto['symmetricDifference'] === symmetricDifference &&
    proto['isSubsetOf'] === isSubsetOf &&
    proto['isSupersetOf'] === isSupersetOf &&
    proto['isDisjointFrom'] === isDisjointFrom
  )
}

export function apply(): void {
  if (!isSupported()) {
    const methods = {union, intersection, difference, symmetricDifference, isSubsetOf, isSupersetOf, isDisjointFrom}
    for (const [name, value] of Object.entries(methods)) {
      Object.defineProperty(Set.prototype, name, {value, writable: true, enumerable: false, configurable: true})
    }
  }
}
