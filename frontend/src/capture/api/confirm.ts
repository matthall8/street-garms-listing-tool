import type { CaptureAction, SheetOutcome } from "../state"
import { FALLBACK_MESSAGE, isSignedOut, readErrorMessage, REQUEST_HEADERS } from "./requests"

// The client limit on a confirm and on Post to Sheet: the append
// times out at 10 s and a cold start takes about 13 s.
export const CONFIRM_TIMEOUT_MS = 30000

export const confirmItem = async (item_id: string, final_value: string, abortSignal: AbortSignal): Promise<CaptureAction> => {
  try {
    const response = await fetch(`/items/${item_id}/confirm`, {
      method: "POST",
      body: JSON.stringify({ final_value }),
      signal: abortSignal,
      headers: { ...REQUEST_HEADERS, "Content-Type": "application/json" },
    })
    // 200: the final value is saved; `sheet` says whether the append reached the Sheet.
    if (response.ok) {
      const body: { sheet: SheetOutcome } = await response.json()
      return { type: "confirmAnswered", sheet: body.sheet }
    }
    // IAP's 401: the sign-in has expired.
    if (isSignedOut(response)) {
      return { type: "signedOut" }
    }
    // Refused or errored: the message shows inline. Only a 409
    // (fixed in the Sheet, D7 step 4) and a 404 (upload again) leave the screen;
    // anything else stays, since a repeated confirm makes no second append.
    const errorMessage = await readErrorMessage(response)
    const then = response.status === 409 ? "nextLabel" : response.status === 404 ? "retake" : "stay"
    return { type: "confirmFailed", error: { errorMessage, then } }
  } catch {
    // No response (the 30 s limit aborted it, or the network failed), or a 200
    // whose body isn't JSON: the fallback, and Confirm enabled again.
    return { type: "confirmFailed", error: { errorMessage: FALLBACK_MESSAGE, then: "stay" } }
  }
}

export const postToSheet = async (item_id: string, abortSignal: AbortSignal): Promise<CaptureAction> => {
  try {
    const response = await fetch(`/items/${item_id}/post-to-sheet`, {
      method: "POST",
      signal: abortSignal,
      headers: REQUEST_HEADERS,
    })
    // 200: `sheet` says whether the append reached the Sheet.
    if (response.ok) {
      const body: { sheet: SheetOutcome } = await response.json()
      return { type: "postAnswered", sheet: body.sheet }
    }
    // IAP's 401: the sign-in has expired.
    if (isSignedOut(response)) {
      return { type: "signedOut" }
    }
    // Refused or errored: the message is check the Sheet's added line.
    const errorMessage = await readErrorMessage(response)
    return { type: "postFailed", errorMessage }
  } catch {
    // Aborted at 30 s, network failure, or a non-JSON 200: the fallback.
    // A retap may add a duplicate row if this append landed (ADR-0007).
    return { type: "postFailed", errorMessage: FALLBACK_MESSAGE }
  }
}

