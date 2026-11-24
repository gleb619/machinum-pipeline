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
