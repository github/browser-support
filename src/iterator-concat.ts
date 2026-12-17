type IteratorRecord = {iterator: object; next: unknown}
type AnyFunction = (this: unknown, ...args: unknown[]) => unknown
type ConcatState = {
  items: Array<{iterable: object; method: AnyFunction}>
  index: number
  inner: IteratorRecord | null
  running: boolean
  done: boolean
}
type IteratorGlobal = {prototype: object; concat?: unknown}

// Stands in for the internal slots of Iterator Helper objects.
const states = /*#__PURE__*/ new WeakMap<object, ConcatState>()

// Created on first use so that merely importing this module does no work.
let helperPrototype: object | undefined

/*#__PURE__*/
function getIterator(): IteratorGlobal | undefined {
  const candidate = (globalThis as typeof globalThis & {Iterator?: IteratorGlobal}).Iterator
  return (typeof candidate === 'function' || typeof candidate === 'object') && candidate !== null
    ? candidate
    : undefined
}

/*#__PURE__*/
function isObject(value: unknown): value is Record<PropertyKey, unknown> {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

/*#__PURE__*/
function getState(helper: unknown): ConcatState {
  const state = isObject(helper) ? states.get(helper) : undefined
  if (!state) {
    throw new TypeError('Receiver is not an Iterator Helper created by Iterator.concat')
  }
  if (state.running) {
    throw new TypeError('Iterator Helper is already running')
  }
  return state
}

const methods = /*#__PURE__*/ {
  next(this: unknown): IteratorResult<unknown> {
    const state = getState(this)
    if (state.done) return {value: undefined, done: true}
    state.running = true
    try {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        if (!state.inner) {
          const item = state.items[state.index++]
          if (!item) {
            state.done = true
            return {value: undefined, done: true}
          }
          const iterator = Reflect.apply(item.method, item.iterable, [])
          if (!isObject(iterator)) throw new TypeError('Iterator is not an object')
          state.inner = {iterator, next: iterator.next}
        }
        const result = Reflect.apply(state.inner.next as AnyFunction, state.inner.iterator, [])
        if (!isObject(result)) throw new TypeError('Iterator result is not an object')
        if (!result.done) return {value: result.value, done: false}
        state.inner = null
      }
    } catch (error) {
      state.done = true
      throw error
    } finally {
      state.running = false
    }
  },
  return(this: unknown): IteratorResult<unknown> {
    const state = getState(this)
    if (state.done) return {value: undefined, done: true}
    state.done = true
    const inner = state.inner
    state.inner = null
    if (inner) {
      state.running = true
      try {
        const ret = (inner.iterator as {return?: unknown}).return
        if (ret != null) {
          if (typeof ret !== 'function') throw new TypeError('Iterator return is not a function')
          if (!isObject(Reflect.apply(ret, inner.iterator, []))) {
            throw new TypeError('Iterator result is not an object')
          }
        }
      } finally {
        state.running = false
      }
    }
    return {value: undefined, done: true}
  },
}

// A method shorthand keeps `name` and the non-constructor behaviour of the native function, even once minified.
const statics = /*#__PURE__*/ {
  concat(...items: unknown[]): Iterator<unknown> {
    const records: ConcatState['items'] = []
    for (const item of items) {
      if (!isObject(item)) throw new TypeError('Iterator.concat requires iterable objects')
      const method = item[Symbol.iterator]
      if (method == null) throw new TypeError('Iterator.concat requires iterable objects')
      if (typeof method !== 'function') throw new TypeError('Symbol.iterator is not a function')
      records.push({iterable: item, method: method as AnyFunction})
    }
    const iteratorPrototype = (getIterator() as IteratorGlobal).prototype
    if (!helperPrototype || Object.getPrototypeOf(helperPrototype) !== iteratorPrototype) {
      helperPrototype = Object.create(iteratorPrototype, {
        next: {value: methods.next, writable: true, configurable: true},
        return: {value: methods.return, writable: true, configurable: true},
        [Symbol.toStringTag]: {value: 'Iterator Helper', configurable: true},
      }) as object
    }
    const helper = Object.create(helperPrototype) as Iterator<unknown>
    states.set(helper, {items: records, index: 0, inner: null, running: false, done: false})
    return helper
  },
}
const concat = statics.concat

/*#__PURE__*/
export function isSupported(): boolean {
  const iterator = getIterator()
  return iterator !== undefined && typeof iterator.concat === 'function'
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  const iterator = getIterator()
  return iterator !== undefined && iterator.concat === concat
}

export function apply(): void {
  const iterator = getIterator()
  if (!iterator || isSupported()) return
  Object.defineProperty(iterator, 'concat', {value: concat, writable: true, enumerable: false, configurable: true})
}
