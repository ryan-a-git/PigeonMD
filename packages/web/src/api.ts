/** Typed REST client for the PigeonMD server (base `/api`). */

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** Extract a human-readable message from any thrown value. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message
  if (e instanceof Error) return e.message
  return String(e)
}

/** Reads that take longer than this are treated as hung so the page can show an error and retry. */
const READ_TIMEOUT_MS = 20_000

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      // Only reads get a timeout: writes (sync, git push) can legitimately run long.
      signal: method === 'GET' ? AbortSignal.timeout(READ_TIMEOUT_MS) : undefined,
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') {
      throw new ApiError(0, `PigeonMD server did not answer within ${READ_TIMEOUT_MS / 1000}s`)
    }
    throw new ApiError(0, 'cannot reach PigeonMD server — is it running on 127.0.0.1:4747?')
  }

  if (!res.ok) {
    let message = `request failed (${res.status})`
    try {
      const data = (await res.json()) as { error?: string }
      if (typeof data.error === 'string' && data.error.length > 0) message = data.error
    } catch {
      // non-JSON error body — keep the generic message
    }
    throw new ApiError(res.status, message)
  }

  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text.length > 0 ? (JSON.parse(text) as T) : (undefined as T))
}

/** Append URL-encoded query params to a path. */
export function withQuery(path: string, params: Record<string, string>): string {
  const q = new URLSearchParams(params).toString()
  return q.length > 0 ? `${path}?${q}` : path
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}
