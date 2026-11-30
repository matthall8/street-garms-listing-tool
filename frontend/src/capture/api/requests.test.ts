import { describe, expect, it } from 'vitest'
import { FALLBACK_MESSAGE, isSignedOut, readErrorMessage, REQUEST_HEADERS } from './requests'

const IAP_HEADER = 'X-Goog-IAP-Generated-Response'

describe('readErrorMessage', () => {
  it.each([400, 404, 409, 413, 502])('JSON with a string detail gives that detail (%i)', async (status) => {
    const response = new Response(JSON.stringify({ detail: 'Message from the server.' }), { status })
    expect(await readErrorMessage(response)).toBe('Message from the server.')
  })

  it('an HTML error page gets the fallback, never the raw body', async () => {
    const response = new Response('<html><body>Service Unavailable</body></html>', { status: 503 })
    expect(await readErrorMessage(response)).toBe(FALLBACK_MESSAGE)
  })

  it('an empty body gets the fallback', async () => {
    expect(await readErrorMessage(new Response(null, { status: 502 }))).toBe(FALLBACK_MESSAGE)
  })

  it.each([{}, { detail: 5 }, { detail: null }, null, 'a string', ['detail']])(
    'JSON without a string detail gets the fallback (%j)',
    async (body) => {
      const response = new Response(JSON.stringify(body), { status: 400 })
      expect(await readErrorMessage(response)).toBe(FALLBACK_MESSAGE)
    },
  )
})

describe('isSignedOut', () => {
  it("is true for IAP's 401", () => {
    expect(isSignedOut(new Response(null, { status: 401, headers: { [IAP_HEADER]: 'true' } }))).toBe(true)
  })

  it('is false for a 401 without the IAP header', () => {
    expect(isSignedOut(new Response(null, { status: 401 }))).toBe(false)
  })

  it('is false for a 401 whose IAP header is not "true"', () => {
    expect(isSignedOut(new Response(null, { status: 401, headers: { [IAP_HEADER]: 'false' } }))).toBe(false)
  })

  it.each([400, 403, 502])('is false for another status carrying the IAP header (%i)', (status) => {
    expect(isSignedOut(new Response(null, { status, headers: { [IAP_HEADER]: 'true' } }))).toBe(false)
  })
})

it('REQUEST_HEADERS asks IAP for a 401, not a redirect, and sets no Content-Type', () => {
  expect(REQUEST_HEADERS).toEqual({ 'X-Requested-With': 'XMLHttpRequest' })
})
