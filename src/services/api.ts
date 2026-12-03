export async function getAuthHeader(): Promise<HeadersInit> {
  const token = localStorage.getItem('firebase_token')
  const headers: HeadersInit = {}
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }
  return headers
}

function normalizeUrl(url: string): string {
  return url.replace(/\/+$/, '')
}

export async function fetchApi(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  const authHeaders = await getAuthHeader()
  return fetch(normalizeUrl(url), {
    ...options,
    headers: { ...authHeaders, ...options.headers },
    credentials: 'include',
  })
}

/** An HTTP error carrying the response status and decoded `detail` payload. */
export class ApiError extends Error {
  readonly status: number
  readonly detail: unknown

  constructor(message: string, status: number, detail: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

function detailMessage(detail: unknown, status: number): string {
  if (Array.isArray(detail)) {
    return detail
      .map((e: { msg?: string } | string) => {
        if (typeof e === 'string') return e
        return e.msg || String(e)
      })
      .join('; ')
  }
  if (typeof detail === 'string') return detail
  return `Request failed: ${status}`
}

export async function fetchJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetchApi(url, options)
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    const detail = data.detail
    throw new ApiError(detailMessage(detail, response.status), response.status, detail)
  }
  return response.json()
}
