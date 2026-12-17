// Dialogs whose cancel event is being dispatched by requestClose, with the return value to close them with.
// A re-entrant call only replaces that value, like the "request close return value" of the HTML standard.
const requests = /*#__PURE__*/ new WeakMap<HTMLDialogElement, {returnValue?: string}>()

// Captured by apply() rather than at import time. Used instead of `this` methods so that overrides on the
// instance cannot suppress the cancel event or the close, and the getter also accepts dialogs of other realms.
let openGetter: (this: unknown) => boolean
let isConnectedGetter: (this: unknown) => boolean
let nativeClose: (this: unknown, returnValue?: string) => void
let nativeDispatchEvent: (this: unknown, event: Event) => boolean

// A method shorthand keeps `name` and the non-constructor behaviour of the native function, even once minified.
const methods = /*#__PURE__*/ {
  requestClose(this: HTMLDialogElement, ...args: [returnValue?: string]): void {
    // The brand check comes first, as for a native method, before the argument conversion.
    openGetter.call(this)
    // A template literal throws for a Symbol, as the DOMString conversion does, where String() would not.
    const returnValue = args[0] === undefined ? undefined : `${args[0]}`
    // The conversion can run script that closes or removes the dialog, so the state is read after it.
    if (!openGetter.call(this) || !isConnectedGetter.call(this)) return
    const request = requests.get(this)
    if (request) {
      request.returnValue = returnValue
      return
    }
    const current = {returnValue}
    requests.set(this, current)
    // Modal dialogs may get a non-cancelable cancel event from the platform's close watcher when there is
    // no user activation. That state is not observable from script, so the event is always cancelable.
    const proceed = nativeDispatchEvent.call(this, new Event('cancel', {cancelable: true}))
    requests.delete(this)
    // A cancel handler may have closed or removed the dialog, which must not be closed again.
    if (proceed && openGetter.call(this) && isConnectedGetter.call(this)) nativeClose.call(this, current.returnValue)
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
  openGetter = (Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'open') as {get: typeof openGetter}).get
  isConnectedGetter = (
    Object.getOwnPropertyDescriptor(Node.prototype, 'isConnected') as {get: typeof isConnectedGetter}
  ).get
  nativeClose = HTMLDialogElement.prototype.close
  nativeDispatchEvent = EventTarget.prototype.dispatchEvent
  Object.defineProperty(proto, 'requestClose', {
    value: requestClose,
    writable: true,
    enumerable: true,
    configurable: true,
  })
}
