export const FALLBACK_MESSAGE = "Something went wrong. Please try again."

// An error response's message: a JSON body's string `detail`, otherwise the
// fallback. Never the raw body.
export const readErrorMessage = async (response: Response): Promise<string> => {
    let errorBody: unknown
    try {
        errorBody = await response.json()
    } catch {
        return FALLBACK_MESSAGE
    }
    if (
        typeof errorBody === "object" &&
        errorBody !== null &&
        "detail" in errorBody &&
        typeof errorBody.detail === "string"
    ) {
        return errorBody.detail
    }
    return FALLBACK_MESSAGE
}

// IAP's answer to a request without a valid session: a 401 it generated, not
// the app's.
export const isSignedOut = (response: Response): boolean => {
    if(response.status === 401 && response.headers.get("X-Goog-IAP-Generated-Response") === "true") {
        return true
    }
    return false
}

// Sent on every request so IAP answers an expired session with a 401, not a
// redirect to sign-in.
export const REQUEST_HEADERS = {
    "X-Requested-With": "XMLHttpRequest",
} as const
