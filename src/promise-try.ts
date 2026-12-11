/*#__PURE__*/
export function promiseTry<T, A extends unknown[]>(
  this: PromiseConstructor,
  func: (...args: A) => T | PromiseLike<T>,
  ...args: A
): Promise<T> {
  let resolve: ((value: T | PromiseLike<T>) => void) | undefined
  let reject: ((reason?: unknown) => void) | undefined
  const promise = new this<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  if (typeof resolve !== 'function' || typeof reject !== 'function') {
    throw new TypeError('Promise resolve or reject function is not callable')
  }
  let result: T | PromiseLike<T>
  try {
    result = func(...args)
  } catch (error) {
    reject(error)
    return promise
  }
  resolve(result)
  return promise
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
