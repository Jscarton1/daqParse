// Where Django runs. Set VITE_API_URL (e.g. in frontend/.env) to point the
// app at another server; without it, the local development server is used.
export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000"

// Logging in stores two tokens (see login-form.jsx):
//   access  - sent with every request, expires after 8 hours
//   refresh - lasts 7 days, and is only used to get a new access token
// (the lifetimes are set by SIMPLE_JWT in backend/daqParse/settings.py)

function send(path, options) {
  const token = localStorage.getItem("access")

  return fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...options.headers,
    },
  })
}

// Swaps the refresh token for a new access token. Returns true if it worked.
async function refreshAccessToken() {
  const refresh = localStorage.getItem("refresh")
  if (!refresh) return false

  try {
    const response = await fetch(`${API_URL}/token/refresh/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh }),
    })
    if (!response.ok) return false

    const data = await response.json()
    localStorage.setItem("access", data.access)
    return true
  } catch {
    return false
  }
}

// Works like fetch(), but adds the Django address in front of the path and
// sends the logged-in user's token so protected endpoints accept the request.
// Example: apiFetch("/users/")  ->  GET http://localhost:8000/users/
//
// If Django says the token has expired (401), it gets a new one and tries the
// request once more. If that's not possible either, the user is logged out and
// sent back to the login page.
export async function apiFetch(path, options = {}) {
  let response = await send(path, options)

  if (response.status === 401 && (await refreshAccessToken())) {
    response = await send(path, options)
  }

  if (response.status === 401) {
    localStorage.removeItem("access")
    localStorage.removeItem("refresh")
    window.location.assign("/")
  }

  return response
}

// An error from Django, with its message already turned into a sentence.
export class ApiError extends Error {
  constructor(message, status, body) {
    super(message)
    this.status = status
    this.body = body
  }
}

// Django sends errors as {"detail": "..."} or {"field_name": ["..."]}.
export function errorMessage(body, fallback = "Something went wrong.") {
  if (!body || typeof body !== "object") return fallback
  if (typeof body.detail === "string") return body.detail
  const messages = Object.entries(body).map(([field, errors]) => {
    const text = [].concat(errors).flat().join(" ")
    return field === "detail" || field === "non_field_errors" ? text : `${field.replaceAll("_", " ")}: ${text}`
  })
  return messages.length > 0 ? messages.join(" ") : fallback
}

// Downloads a file from Django (e.g. an Excel export) and saves it under
// `filename`. A plain link can't be used because it wouldn't send the token.
export async function downloadFile(path, filename) {
  let response
  try {
    response = await apiFetch(path)
  } catch {
    throw new ApiError("Can't reach the server. Is Django running?", 0, null)
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new ApiError(errorMessage(data, `Download failed (error ${response.status}).`), response.status, data)
  }

  // Turn the file into a temporary link and click it, which saves the file.
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Sends a request and returns the JSON answer, or throws an ApiError.
//   apiRequest("/costs/jobs/")                                  GET
//   apiRequest("/costs/jobs/", { method: "POST", body: {...} }) JSON body
//   apiRequest("/costs/estimates/upload/", { method: "POST", formData })
export async function apiRequest(path, { method = "GET", body, formData } = {}) {
  let response
  try {
    response = await apiFetch(path, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
    })
  } catch {
    throw new ApiError("Can't reach the server. Is Django running?", 0, null)
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(errorMessage(data, `Request failed (error ${response.status}).`), response.status, data)
  }
  return data
}
