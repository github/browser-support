type BytesMethod = () => Promise<Uint8Array>

const prototypes = () =>
  [Blob.prototype, Request.prototype, Response.prototype] as unknown as Array<Record<string, unknown>>

const installed = /*#__PURE__*/ new Map<Record<string, unknown>, BytesMethod>()

// Calls the prototype's own arrayBuffer captured now, so a receiver's overridden arrayBuffer can't change the result
// and a receiver of the wrong type fails the native brand check.
function createBytes(arrayBuffer: (this: unknown) => Promise<ArrayBuffer>): BytesMethod {
  return async function bytes(this: unknown): Promise<Uint8Array> {
    return new Uint8Array(await arrayBuffer.call(this))
  }
}

/*#__PURE__*/
export function isSupported(): boolean {
  return prototypes().every(proto => 'bytes' in proto && typeof proto['bytes'] === 'function')
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  return prototypes().every(proto => installed.has(proto) && proto['bytes'] === installed.get(proto))
}

export function apply(): void {
  // Each prototype is patched on its own: browsers shipped Request/Response.bytes before Blob.bytes
  for (const proto of prototypes()) {
    if (typeof proto['bytes'] !== 'function') {
      const value = createBytes(proto['arrayBuffer'] as (this: unknown) => Promise<ArrayBuffer>)
      installed.set(proto, value)
      Object.defineProperty(proto, 'bytes', {value, enumerable: true, writable: true, configurable: true})
    }
  }
}
