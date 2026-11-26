/**
 * URI string parsing helpers.
 */

/**
 * Decode a URI component, returning the raw text if decoding fails.
 */
function safeDecode(text: string, rawUri: string): string {
  try {
    return decodeURIComponent(text)
  } catch (err) {
    if (err instanceof URIError) return text
    throw new Error(
      `Malformed query in URI ${rawUri}: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

/**
 * Parse a query string into key-value pairs.
 * Splits each part on the first '=' only and includes the URI in any error.
 */
export function parseQueryString(
  query: string | undefined,
  rawUri: string,
): Record<string, string> {
  const result: Record<string, string> = {}
  if (!query) return result
  for (const part of query.split('&')) {
    if (!part) continue
    const eqIndex = part.indexOf('=')
    let rawKey: string
    let rawValue: string
    if (eqIndex === -1) {
      rawKey = part
      rawValue = ''
    } else {
      rawKey = part.slice(0, eqIndex)
      rawValue = part.slice(eqIndex + 1)
    }
    const key = safeDecode(rawKey, rawUri)
    if (key) {
      result[key] = safeDecode(rawValue, rawUri)
    }
  }
  return result
}

/**
 * Replace (or append) one query param, keeping the rest of the URI verbatim — scheme,
 * host, path, other params and fragment are untouched. `encodedValue` must already be
 * URI-encoded; use `encodeURIComponent` for values that can contain reserved characters.
 */
export function replaceQueryParam(uri: string, key: string, encodedValue: string): string {
  const hashIndex = uri.indexOf('#')
  const fragment = hashIndex === -1 ? '' : uri.slice(hashIndex)
  const base = hashIndex === -1 ? uri : uri.slice(0, hashIndex)
  const queryIndex = base.indexOf('?')
  const head = queryIndex === -1 ? base : base.slice(0, queryIndex)

  const parts: string[] = []
  if (queryIndex !== -1) {
    for (const part of base.slice(queryIndex + 1).split('&')) {
      if (!part) continue
      const eqIndex = part.indexOf('=')
      const rawKey = eqIndex === -1 ? part : part.slice(0, eqIndex)
      let decodedKey = rawKey
      try {
        decodedKey = decodeURIComponent(rawKey)
      } catch {
        // Keep the raw key: an undecodable param name cannot match `key`.
      }
      if (decodedKey !== key) parts.push(part)
    }
  }
  parts.push(`${encodeURIComponent(key)}=${encodedValue}`)
  return `${head}?${parts.join('&')}${fragment}`
}
