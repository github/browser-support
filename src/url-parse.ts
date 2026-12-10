/*#__PURE__*/
export function urlParse(url: string | URL, base?: string | URL): URL | null {
  try {
    return new URL(url, base)
  } catch {
    return null
  }
}

/*#__PURE__*/
export function isSupported(): boolean {
  return 'parse' in URL && typeof URL.parse === 'function'
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  return 'parse' in URL && URL.parse === urlParse
}

export function apply(): void {
  if (!isSupported()) {
    Object.assign(URL, {parse: urlParse})
  }
}
