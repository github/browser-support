/*#__PURE__*/
export function urlParse(url: string | URL, ...rest: [base?: string | URL]): URL | null {
  // WebIDL: a missing `url` throws, and USVString conversion runs before (and outside) the parse attempt
  if (arguments.length === 0)
    throw new TypeError("Failed to execute 'parse' on 'URL': 1 argument required, but only 0 present.")
  const urlString = `${url}`
  const base = rest[0]
  const baseString = base === undefined ? undefined : `${base}`
  try {
    return new URL(urlString, baseString)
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
