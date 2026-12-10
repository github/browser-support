/*#__PURE__*/
export function promiseTry<T, A extends unknown[]>(
  this: PromiseConstructor,
  func: (...args: A) => T | PromiseLike<T>,
  ...args: A
): Promise<T> {
  return new this(resolve => resolve(func(...args)))
}

/*#__PURE__*/
export function isSupported(): boolean {
  return 'try' in Promise && typeof Promise.try === 'function'
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  return 'try' in Promise && Promise.try === promiseTry
}

export function apply(): void {
  if (!isSupported()) {
    Object.assign(Promise, {try: promiseTry})
  }
}
