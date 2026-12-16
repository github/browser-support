type Disposer = () => unknown
type State = {stack: Disposer[]; disposed: boolean}
type Constructor = new (...args: never[]) => unknown
type Disposal = (this: unknown) => unknown
type Implementation = {
  SuppressedError: Constructor
  DisposableStack: Constructor
  AsyncDisposableStack: Constructor
  dispose: Disposal
  asyncDispose: Disposal
}
type SymbolRegistry = {dispose?: symbol; asyncDispose?: symbol}
type SuppressedErrorConstructor = new (error: unknown, suppressed: unknown, message?: string) => Error
type Prototype = Record<string | symbol, unknown>

// Created on first use so that merely importing this module does no work.
let implementation: Implementation | undefined

const symbols = () => Symbol as unknown as SymbolRegistry
const globals = () => globalThis as unknown as Record<string, unknown>

// %IteratorPrototype%
const iteratorPrototype = () => Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) as Prototype

// %AsyncIteratorPrototype%
const asyncIteratorPrototype = () =>
  Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype) as Prototype

function hasSymbols(): boolean {
  return typeof symbols().dispose === 'symbol' && typeof symbols().asyncDispose === 'symbol'
}

function createImplementation(): Implementation {
  const dispose = symbols().dispose as symbol
  const asyncDispose = symbols().asyncDispose as symbol
  const define = (target: object, key: string | symbol, value: unknown) =>
    Object.defineProperty(target, key, {value, writable: true, enumerable: false, configurable: true})

  // Function expressions named by their property keys keep the native names even once minified.
  const {SuppressedError} = {
    SuppressedError: function (this: unknown, error: unknown, suppressed: unknown, message?: unknown) {
      const instance = Reflect.construct(Error, message === undefined ? [] : [message], new.target ?? SuppressedError)
      define(instance, 'error', error)
      define(instance, 'suppressed', suppressed)
      return instance
    } as unknown as Constructor,
  }
  Object.setPrototypeOf(SuppressedError, Error)
  Object.defineProperty(SuppressedError, 'prototype', {
    value: Object.create(Error.prototype, {
      constructor: {value: SuppressedError, writable: true, configurable: true},
      name: {value: 'SuppressedError', writable: true, configurable: true},
      message: {value: '', writable: true, configurable: true},
    }),
    writable: false,
  })

  const stateOf = (states: WeakMap<object, State>, receiver: unknown): State => {
    const state = states.get(receiver as object)
    if (!state) throw new TypeError('Receiver is not a resource stack')
    return state
  }
  const openStateOf = (states: WeakMap<object, State>, receiver: unknown): State => {
    const state = stateOf(states, receiver)
    if (state.disposed) throw new ReferenceError('The resource stack is already disposed')
    return state
  }
  const assertCallable = (onDispose: unknown) => {
    if (typeof onDispose !== 'function') throw new TypeError(`${String(onDispose)} is not a function`)
  }
  const assertObject = (value: unknown) => {
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null) {
      throw new TypeError(`${String(value)} is not an object`)
    }
  }
  // The error thrown later during disposal wraps the one thrown earlier.
  const suppress = (error: unknown, previous: unknown) =>
    new (globals().SuppressedError as SuppressedErrorConstructor)(
      error,
      previous,
      'An error was suppressed during disposal',
    )

  // Marks a null or undefined resource, which has nothing to dispose but still counts as an async disposal.
  const nullish: Disposer = () => {}

  const syncStates = new WeakMap<object, State>()
  const asyncStates = new WeakMap<object, State>()

  // Class members are non-enumerable, writable and configurable, like the native ones.
  const {DisposableStack} = {
    DisposableStack: class {
      constructor() {
        syncStates.set(this, {stack: [], disposed: false})
      }
      use(this: unknown, value: unknown): unknown {
        const state = openStateOf(syncStates, this)
        if (value !== null && value !== undefined) {
          assertObject(value)
          const method = (value as Prototype)[dispose]
          assertCallable(method)
          state.stack.push(() => Reflect.apply(method as Disposal, value, []))
        }
        return value
      }
      dispose(this: unknown): void {
        const state = stateOf(syncStates, this)
        if (state.disposed) return
        state.disposed = true
        const stack = state.stack
        state.stack = []
        let failed = false
        let error: unknown
        // Popping releases each disposer, and the resource it captured, as soon as it has run
        for (let disposer; (disposer = stack.pop()); ) {
          try {
            disposer()
          } catch (thrown) {
            error = failed ? suppress(thrown, error) : thrown
            failed = true
          }
        }
        if (failed) throw error
      }
      adopt(this: unknown, value: unknown, onDispose: unknown): unknown {
        const state = openStateOf(syncStates, this)
        assertCallable(onDispose)
        state.stack.push(() => (onDispose as (value: unknown) => unknown)(value))
        return value
      }
      defer(this: unknown, onDispose: unknown): void {
        const state = openStateOf(syncStates, this)
        assertCallable(onDispose)
        state.stack.push(onDispose as Disposer)
      }
      move(this: unknown): unknown {
        const state = openStateOf(syncStates, this)
        const moved = new DisposableStack()
        stateOf(syncStates, moved).stack = state.stack
        state.stack = []
        state.disposed = true
        return moved
      }
      get disposed(): boolean {
        return stateOf(syncStates, this).disposed
      }
    } as unknown as Constructor,
  }
  const syncProto = DisposableStack.prototype as Prototype
  define(syncProto, dispose, syncProto.dispose)
  Object.defineProperty(syncProto, Symbol.toStringTag, {value: 'DisposableStack', configurable: true})

  const {AsyncDisposableStack} = {
    AsyncDisposableStack: class {
      constructor() {
        asyncStates.set(this, {stack: [], disposed: false})
      }
      use(this: unknown, value: unknown): unknown {
        const state = openStateOf(asyncStates, this)
        if (value !== null && value !== undefined) {
          assertObject(value)
          const method = (value as Prototype)[asyncDispose]
          if (method === undefined || method === null) {
            // The result of a synchronous disposer is not awaited
            const syncMethod = (value as Prototype)[dispose]
            assertCallable(syncMethod)
            state.stack.push(() => void Reflect.apply(syncMethod as Disposal, value, []))
          } else {
            assertCallable(method)
            state.stack.push(() => Reflect.apply(method as Disposal, value, []))
          }
        } else {
          state.stack.push(nullish)
        }
        return value
      }
      async disposeAsync(this: unknown): Promise<void> {
        const state = stateOf(asyncStates, this)
        if (state.disposed) return
        state.disposed = true
        const stack = state.stack
        state.stack = []
        let failed = false
        let error: unknown
        // Like the spec's `needsAwait` and `hasAwaited`: null and undefined resources only force an await
        // when nothing else has awaited, so they don't delay the disposers before them.
        let needsAwait = false
        let hasAwaited = false
        for (let disposer; (disposer = stack.pop()); ) {
          if (disposer === nullish) {
            needsAwait = true
            continue
          }
          try {
            const result = disposer()
            hasAwaited = true
            await result
          } catch (thrown) {
            error = failed ? suppress(thrown, error) : thrown
            failed = true
          }
        }
        if (needsAwait && !hasAwaited) await undefined
        if (failed) throw error
      }
      adopt(this: unknown, value: unknown, onDispose: unknown): unknown {
        const state = openStateOf(asyncStates, this)
        assertCallable(onDispose)
        state.stack.push(() => (onDispose as (value: unknown) => unknown)(value))
        return value
      }
      defer(this: unknown, onDispose: unknown): void {
        const state = openStateOf(asyncStates, this)
        assertCallable(onDispose)
        state.stack.push(onDispose as Disposer)
      }
      move(this: unknown): unknown {
        const state = openStateOf(asyncStates, this)
        const moved = new AsyncDisposableStack()
        stateOf(asyncStates, moved).stack = state.stack
        state.stack = []
        state.disposed = true
        return moved
      }
      get disposed(): boolean {
        return stateOf(asyncStates, this).disposed
      }
    } as unknown as Constructor,
  }
  const asyncProto = AsyncDisposableStack.prototype as Prototype
  define(asyncProto, asyncDispose, asyncProto.disposeAsync)
  Object.defineProperty(asyncProto, Symbol.toStringTag, {value: 'AsyncDisposableStack', configurable: true})

  // Computed method names carry the native names, `[Symbol.dispose]` and `[Symbol.asyncDispose]`.
  const iterators = {
    [dispose](this: unknown): void {
      const method = (this as {return?: unknown}).return
      if (method !== undefined && method !== null) Reflect.apply(method as Disposal, this, [])
    },
    async [asyncDispose](this: unknown): Promise<void> {
      const method = (this as {return?: unknown}).return
      if (method !== undefined && method !== null) await Reflect.apply(method as Disposal, this, [])
    },
  } as Prototype

  return {
    SuppressedError,
    DisposableStack,
    AsyncDisposableStack,
    dispose: iterators[dispose] as Disposal,
    asyncDispose: iterators[asyncDispose] as Disposal,
  }
}

/*#__PURE__*/
export function isSupported(): boolean {
  const {dispose, asyncDispose} = symbols()
  const registry = globals()
  return (
    hasSymbols() &&
    typeof registry.SuppressedError === 'function' &&
    typeof registry.DisposableStack === 'function' &&
    typeof registry.AsyncDisposableStack === 'function' &&
    typeof iteratorPrototype()[dispose as symbol] === 'function' &&
    typeof asyncIteratorPrototype()[asyncDispose as symbol] === 'function'
  )
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  if (!implementation || !hasSymbols()) return false
  const {dispose, asyncDispose} = symbols()
  const registry = globals()
  return (
    registry.SuppressedError === implementation.SuppressedError &&
    registry.DisposableStack === implementation.DisposableStack &&
    registry.AsyncDisposableStack === implementation.AsyncDisposableStack &&
    iteratorPrototype()[dispose as symbol] === implementation.dispose &&
    asyncIteratorPrototype()[asyncDispose as symbol] === implementation.asyncDispose
  )
}

export function apply(): void {
  if (isSupported()) return
  const registry = symbols()
  // Each piece is patched on its own, in case a browser ships some of them before the others
  if (typeof registry.dispose !== 'symbol') {
    Object.defineProperty(Symbol, 'dispose', {value: Symbol('Symbol.dispose')})
  }
  if (typeof registry.asyncDispose !== 'symbol') {
    Object.defineProperty(Symbol, 'asyncDispose', {value: Symbol('Symbol.asyncDispose')})
  }
  const {dispose, asyncDispose} = registry as Required<SymbolRegistry>
  const polyfill = (implementation ||= createImplementation())
  const registryGlobals = globals()
  for (const name of ['SuppressedError', 'DisposableStack', 'AsyncDisposableStack'] as const) {
    if (typeof registryGlobals[name] !== 'function') {
      Object.defineProperty(globalThis, name, {
        value: polyfill[name],
        writable: true,
        enumerable: false,
        configurable: true,
      })
    }
  }
  const targets = [
    [iteratorPrototype(), dispose, polyfill.dispose],
    [asyncIteratorPrototype(), asyncDispose, polyfill.asyncDispose],
  ] as const
  for (const [prototype, key, method] of targets) {
    if (typeof prototype[key] !== 'function') {
      Object.defineProperty(prototype, key, {value: method, writable: true, enumerable: false, configurable: true})
    }
  }
}
