// Small wrapper around fetch for talking to our server.
// Throws an Error with the server's message when the request fails.
//
// `body` can be a plain object (sent as JSON) or FormData (for file uploads;
// the browser sets the right headers for those itself).
export async function api(path, { method = 'GET', body } = {}) {
  const isForm = body instanceof FormData
  const response = await fetch(`/api${path}`, {
    method,
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  })

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status})`)
    error.status = response.status
    error.fields = data.fields // per-field messages, e.g. { email: 'Enter a valid email address' }
    throw error
  }
  return data
}
