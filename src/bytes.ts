type BytesHost = Blob | Request | Response

/*#__PURE__*/
export async function bytes(this: BytesHost): Promise<Uint8Array> {
  return new Uint8Array(await this.arrayBuffer())
}

const prototypes = () =>
  [Blob.prototype, Request.prototype, Response.prototype] as unknown as Array<Record<string, unknown>>

/*#__PURE__*/
export function isSupported(): boolean {
  return prototypes().every(proto => 'bytes' in proto && typeof proto['bytes'] === 'function')
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  return prototypes().every(proto => proto['bytes'] === bytes)
}

export function apply(): void {
  // Each prototype is patched on its own: browsers shipped Request/Response.bytes before Blob.bytes
  for (const proto of prototypes()) {
    if (typeof proto['bytes'] !== 'function') {
      Object.defineProperty(proto, 'bytes', {value: bytes, enumerable: true, writable: true, configurable: true})
    }
  }
}
