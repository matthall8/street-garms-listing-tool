import type { CaptureAction, ItemCreated } from "../state"
import { isSignedOut, readErrorMessage, REQUEST_HEADERS } from "./requests"

export const UPLOAD_TIMEOUT_MS = 120000
// The reading screen's switch to the slow line, while the 120 s limit keeps
// running: a warm read is 1.4–3.0 s and a cold start 13.4 s.
export const READ_SLOW_MS = 30000

export const uploadPhoto = async (file: File, abortSignal: AbortSignal): Promise<CaptureAction> => {
  const formData = new FormData()
  formData.append("art_photo", file)
  try {
    const response = await fetch("/items", {
      method: "POST",
      body: formData,
      signal: abortSignal,
      headers: REQUEST_HEADERS,
    })
    // 200: return the item details
    if (response.ok) {
      const body: ItemCreated = await response.json()
      return { type: "successfulResponse", id: body.id, value_shown: body.value_shown }
    }
    // IAP's 401: the sign-in has expired.
    if (isSignedOut(response)) {
      return { type: "signedOut" }
    }
    // 400 or 413: the photo was refused; its detail says why.
    if (response.status === 400 || response.status === 413) {
      const errorMessage = await readErrorMessage(response)
      return { type: "uploadRejected", errorMessage }
    }
    // Any other status: read failed, with fixed wording, so the body is not read.
    return { type: "failedResponse" }
  } catch {
    // No response (the 2-minute timer aborted it, or the network failed), or a
    // 200 whose body isn't JSON.
    if (abortSignal.aborted) {
      return { type: "timeout" }
    }
    return { type: "failedResponse" }
  }
}
