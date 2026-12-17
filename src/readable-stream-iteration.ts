type IterState = {
  reader: ReadableStreamDefaultReader
  preventCancel: boolean
  ongoing: Promise<IteratorResult<unknown>> | null
  finished: boolean
}
type StreamPrototype = {values?: unknown; [Symbol.asyncIterator]?: unknown}

// Stands in for the internal slots of ReadableStream async iterator objects.
const states = /*#__PURE__*/ new WeakMap<object, IterState>()

// Created on first use so that merely importing this module does no work.
let iteratorPrototype: object | undefined

/*#__PURE__*/
function getStreamPrototype(): StreamPrototype | undefined {
  return typeof ReadableStream === 'function' && typeof ReadableStreamDefaultReader === 'function'
    ? (ReadableStream.prototype as StreamPrototype)
    : undefined
}

/*#__PURE__*/
function getState(iterator: unknown): IterState {
  const state =
    (typeof iterator === 'object' || typeof iterator === 'function') && iterator !== null
      ? states.get(iterator)
      : undefined
  if (!state) {
    throw new TypeError('Receiver is not a ReadableStream async iterator')
  }
  return state
}

// Serializes next() and return() calls like the "ongoing promise" of WebIDL async iterators.
function enqueue(state: IterState, steps: () => Promise<IteratorResult<unknown>>): Promise<IteratorResult<unknown>> {
  const previous = state.ongoing
  if (!previous) {
    // Published before running the steps, which run synchronously (so an idle return() releases the lock at once)
    // and may re-enter next() or return() from within a stream's pull(); those calls must queue behind this one.
    let resolve!: (result: IteratorResult<unknown>) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<IteratorResult<unknown>>((res, rej) => {
      resolve = res
      reject = rej
    })
    state.ongoing = promise
    const stepsPromise = steps()
    // Awaited before the caller can react, so a settled operation no longer delays the next one.
    void (async () => {
      try {
        resolve(await stepsPromise)
      } catch (error) {
        reject(error)
      } finally {
        if (state.ongoing === promise) state.ongoing = null
      }
    })()
    return promise
  }
  const promise = (async () => {
    try {
      await previous
    } catch {
      // The failure was already reported to the caller of the earlier call.
    }
    return steps()
  })()
  state.ongoing = promise
  // Awaited before the caller can react, so a settled operation no longer delays the next one.
  void (async () => {
    try {
      await promise
    } catch {
      // Reported to the caller of the operation.
    }
    if (state.ongoing === promise) state.ongoing = null
  })()
  return promise
}

async function nextSteps(state: IterState): Promise<IteratorResult<unknown>> {
  if (state.finished) return {value: undefined, done: true}
  try {
    const result = await state.reader.read()
    if (!result.done) return {value: result.value, done: false}
  } catch (error) {
    state.finished = true
    state.reader.releaseLock()
    throw error
  }
  state.finished = true
  state.reader.releaseLock()
  return {value: undefined, done: true}
}

async function returnSteps(state: IterState, value: unknown): Promise<IteratorResult<unknown>> {
  if (state.finished) return {value, done: true}
  state.finished = true
  const {reader} = state
  if (state.preventCancel) {
    reader.releaseLock()
  } else {
    const cancelled = reader.cancel(value)
    reader.releaseLock()
    await cancelled
  }
  return {value, done: true}
}

// Method shorthands keep `name` and the non-constructor behaviour of the native functions, even once minified.
const methods = /*#__PURE__*/ {
  values(this: ReadableStream, ...args: [options?: {preventCancel?: boolean} | null]): AsyncIterableIterator<unknown> {
    const options = args[0]
    if (options != null && typeof options !== 'object' && typeof options !== 'function') {
      throw new TypeError('The options argument must be an object')
    }
    const preventCancel = Boolean(options?.preventCancel)
    const reader = new ReadableStreamDefaultReader(this)
    if (!iteratorPrototype) {
      // %AsyncIteratorPrototype%
      const asyncIteratorPrototype = Object.getPrototypeOf(
        Object.getPrototypeOf(async function* () {}).prototype,
      ) as object
      iteratorPrototype = Object.create(asyncIteratorPrototype, {
        [Symbol.toStringTag]: {value: 'ReadableStream AsyncIterator', configurable: true},
      }) as object
      Object.assign(iteratorPrototype, {
        next(this: unknown): Promise<IteratorResult<unknown>> {
          try {
            const state = getState(this)
            return enqueue(state, () => nextSteps(state))
          } catch (error) {
            return Promise.reject(error)
          }
        },
        return(this: unknown, ...returnArgs: [value?: unknown]): Promise<IteratorResult<unknown>> {
          try {
            const state = getState(this)
            return enqueue(state, () => returnSteps(state, returnArgs[0]))
          } catch (error) {
            return Promise.reject(error)
          }
        },
      })
    }
    const iterator = Object.create(iteratorPrototype) as AsyncIterableIterator<unknown>
    states.set(iterator, {reader, preventCancel, ongoing: null, finished: false})
    return iterator
  },
}
const values = methods.values

/*#__PURE__*/
export function isSupported(): boolean {
  const proto = getStreamPrototype()
  return proto !== undefined && typeof proto.values === 'function' && typeof proto[Symbol.asyncIterator] === 'function'
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  const proto = getStreamPrototype()
  return proto !== undefined && proto.values === values && proto[Symbol.asyncIterator] === values
}

export function apply(): void {
  const proto = getStreamPrototype()
  if (!proto || isSupported()) return
  if (typeof proto.values !== 'function') {
    Object.defineProperty(proto, 'values', {value: values, writable: true, enumerable: true, configurable: true})
  }
  if (typeof proto[Symbol.asyncIterator] !== 'function') {
    Object.defineProperty(proto, Symbol.asyncIterator, {
      value: proto.values,
      writable: true,
      enumerable: false,
      configurable: true,
    })
  }
}
