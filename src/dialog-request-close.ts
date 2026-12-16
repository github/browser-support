// Dialogs whose cancel event is being dispatched by requestClose, with the return value to close them with.
// A re-entrant call only replaces that value, like the "request close return value" of the HTML standard.
const requests = /*#__PURE__*/ new WeakMap<HTMLDialogElement, {returnValue?: string}>()

// A method shorthand keeps `name` and the non-constructor behaviour of the native function, even once minified.
const methods = /*#__PURE__*/ {
  requestClose(this: HTMLDialogElement, ...args: [returnValue?: string]): void {
    if (!(this instanceof HTMLDialogElement)) {
      throw new TypeError('Illegal invocation')
    }
    // A template literal throws for a Symbol, as the DOMString conversion does, where String() would not.
    const returnValue = args[0] === undefined ? undefined : `${args[0]}`
    if (!this.open) return
    const request = requests.get(this)
    if (request) {
      request.returnValue = returnValue
      return
    }
    const current = {returnValue}
    requests.set(this, current)
    // Modal dialogs may get a non-cancelable cancel event from the platform's close watcher when there is
    // no user activation. That state is not observable from script, so the event is always cancelable.
    const proceed = this.dispatchEvent(new Event('cancel', {cancelable: true}))
    requests.delete(this)
    if (proceed) this.close(current.returnValue)
  },
}
const requestClose = methods.requestClose

/*#__PURE__*/
function getDialogPrototype(): {requestClose?: unknown} | undefined {
  return typeof HTMLDialogElement === 'function'
    ? (HTMLDialogElement.prototype as unknown as {requestClose?: unknown})
    : undefined
}

/*#__PURE__*/
export function isSupported(): boolean {
  const proto = getDialogPrototype()
  return proto !== undefined && typeof proto.requestClose === 'function'
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  const proto = getDialogPrototype()
  return proto !== undefined && proto.requestClose === requestClose
}

export function apply(): void {
  const proto = getDialogPrototype()
  if (!proto || isSupported()) return
  Object.defineProperty(proto, 'requestClose', {
    value: requestClose,
    writable: true,
    enumerable: true,
    configurable: true,
  })
}
