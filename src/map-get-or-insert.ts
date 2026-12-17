type Method = 'getOrInsert' | 'getOrInsertComputed'
type Methods = {
  getOrInsert(this: unknown, key: unknown, value: unknown): unknown
  getOrInsertComputed(this: unknown, key: unknown, callbackfn: unknown): unknown
}
type Primitives = {
  has(this: unknown, key: unknown): boolean
  get(this: unknown, key: unknown): unknown
  set(this: unknown, key: unknown, value: unknown): unknown
}

const names: Method[] = ['getOrInsert', 'getOrInsertComputed']

const targets = () =>
  [
    {proto: Map.prototype as unknown as Record<string, unknown>, weak: false},
    {proto: WeakMap.prototype as unknown as Record<string, unknown>, weak: true},
  ] as const

const installed = /*#__PURE__*/ new Set<unknown>()

const canBeHeldWeakly = (key: unknown) =>
  (typeof key === 'object' && key !== null) ||
  typeof key === 'function' ||
  (typeof key === 'symbol' && Symbol.keyFor(key) === undefined)

// Uses the prototype's own has/get/set captured now, so a receiver's overridden methods can't change the result and a
// receiver of the wrong type fails the native brand check inside `has`. Methods (rather than function declarations)
// are not constructors and carry the native names.
function createMethods(proto: Record<string, unknown>, weak: boolean): Methods {
  const {has, get, set} = proto as unknown as Primitives
  const assertKey = (key: unknown) => {
    if (weak && !canBeHeldWeakly(key)) throw new TypeError('Invalid value used as weak map key')
  }
  return {
    getOrInsert(key, value) {
      const found = has.call(this, key)
      assertKey(key)
      if (found) return get.call(this, key)
      set.call(this, key, value)
      return value
    },
    getOrInsertComputed(key, callbackfn) {
      const found = has.call(this, key)
      if (typeof callbackfn !== 'function') throw new TypeError('callbackfn is not a function')
      assertKey(key)
      if (found) return get.call(this, key)
      if (key === 0) key = 0
      // The callback may have inserted the key itself, in which case its result replaces that entry
      const value = callbackfn(key)
      set.call(this, key, value)
      return value
    },
  }
}

/*#__PURE__*/
export function isSupported(): boolean {
  return targets().every(({proto}) => names.every(name => typeof proto[name] === 'function'))
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  return targets().every(({proto}) => names.every(name => installed.has(proto[name])))
}

export function apply(): void {
  for (const {proto, weak} of targets()) {
    // Each method is patched on its own, in case a browser ships one before the other
    let methods: Methods | undefined
    for (const name of names) {
      if (typeof proto[name] !== 'function') {
        methods ||= createMethods(proto, weak)
        installed.add(methods[name])
        Object.defineProperty(proto, name, {
          value: methods[name],
          writable: true,
          enumerable: false,
          configurable: true,
        })
      }
    }
  }
}
