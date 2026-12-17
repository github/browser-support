type IsError = (value: unknown) => boolean
type ErrorConstructorWithIsError = ErrorConstructor & {isError?: IsError}

let installed: IsError | undefined

// Safari 18.4 ships Error.isError, but it returns false for DOMException (WebKit bug 292727).
function createIsError(native: IsError | undefined): IsError {
  const toString = Object.prototype.toString
  const domExceptionName =
    typeof DOMException === 'function'
      ? Object.getOwnPropertyDescriptor(DOMException.prototype, 'name')?.get
      : undefined

  // The `name` getter brand-checks its receiver, so it throws for anything but a real DOMException.
  const isDOMException = (value: object): boolean => {
    try {
      domExceptionName!.call(value)
      return true
    } catch {
      return false
    }
  }

  // There is no direct [[ErrorData]] check in JavaScript. `Object.prototype.toString` reports it as "Error", unless a
  // `Symbol.toStringTag` overrides that, which a spoof can do as well as an Error subclass. In that case only
  // structuredClone tells them apart, as it checks [[ErrorData]] and clones an Error but a spoof as a plain object.
  // Limitation: a tagged value is only recognised where structuredClone exists and the Error is cloneable, so a tagged
  // Error subclass with a non-cloneable property (such as a function `cause`) is reported as false. A tagged object
  // whose prototype inherits `message` and `name` (an Error of another realm) is cloned too, so a large one costs a
  // full copy.
  const hasErrorData = (value: object): boolean => {
    // A revoked Proxy or a throwing `Symbol.toStringTag` getter makes any of these operations throw; native returns false.
    try {
      if (!(Symbol.toStringTag in value)) return toString.call(value) === '[object Error]'
      // Every DOMException is tagged, so it is recognised here and never reaches structuredClone.
      if (domExceptionName !== undefined && isDOMException(value)) return true
      // structuredClone copies the whole value, so skip it for anything that cannot be an Error (Uint8Array, Map, Blob...).
      // An Error of another realm fails `instanceof` and carries its tag, so it is only recognised by its prototype
      // inheriting the `message` and `name` of every Error. Own properties of a tagged plain object do not count,
      // and `in` does not run getters.
      const proto = Object.getPrototypeOf(value)
      const mayBeError =
        value instanceof Error ||
        toString.call(value) === '[object Error]' ||
        (proto !== null && 'message' in proto && 'name' in proto)
      return mayBeError && structuredClone(value) instanceof Error
    } catch {
      return false
    }
  }

  // A method (rather than a function declaration) is not a constructor and is named `isError`, as the native one is.
  return {
    isError(value: unknown): boolean {
      if (typeof value !== 'object' || value === null) return false
      if (!native) return hasErrorData(value)
      if (native(value)) return true
      // Only a tagged value can be a DOMException, so an untagged `{}` skips the throwing brand check.
      try {
        return domExceptionName !== undefined && Symbol.toStringTag in value && isDOMException(value)
      } catch {
        return false
      }
    },
  }.isError
}

/*#__PURE__*/
export function isSupported(): boolean {
  const {isError} = Error as ErrorConstructorWithIsError
  return typeof isError === 'function' && (typeof DOMException !== 'function' || isError(new DOMException()) === true)
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  return installed !== undefined && (Error as ErrorConstructorWithIsError).isError === installed
}

export function apply(): void {
  if (!isSupported()) {
    const native = (Error as ErrorConstructorWithIsError).isError
    installed = createIsError(typeof native === 'function' ? native : undefined)
    Object.defineProperty(Error, 'isError', {
      value: installed,
      writable: true,
      enumerable: false,
      configurable: true,
    })
  }
}
