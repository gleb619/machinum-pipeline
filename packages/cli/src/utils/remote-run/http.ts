export function authHeaders(token: string | undefined): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export function endpoint(
  base: string,
  path: string,
  params: Record<string, string | undefined> = {},
) {
  const url = new URL(path, `${base.replace(/\/+$/, '')}/`)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value)
  }
  return url.toString()
}

export async function responseError(response: Response): Promise<Error> {
  let message = ''
  try {
    const body = (await response.text()).trim()
    if (body !== '') {
      try {
        const parsed = JSON.parse(body) as { statusMessage?: unknown; error?: unknown }
        const value = parsed.statusMessage ?? parsed.error
        message = typeof value === 'string' ? value : body
      } catch {
        message = body
      }
    }
  } catch {
    message = ''
  }
  return new Error(
    `Remote request failed (${response.status})${message === '' ? '' : `: ${message.slice(0, 500)}`}`,
  )
}

export async function requestJson<T>(
  url: string,
  token: string | undefined,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { ...authHeaders(token), ...(init.headers ?? {}) },
  })
  if (!response.ok) throw await responseError(response)
  return (await response.json()) as T
}
