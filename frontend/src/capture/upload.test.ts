import { afterEach, describe, expect, it, vi } from 'vitest'
import { FALLBACK_MESSAGE } from './requests'
import { uploadPhoto } from './upload'

// Invented values, made at runtime: no code-shaped literals in tracked files.
const ID = crypto.randomUUID()
const VALUE = 'NOT-A-REAL-VALUE'

const photo = () => new File(['x'], 'label.jpg', { type: 'image/jpeg' })
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status })

// Installs a fake fetch that resolves to `response`, and returns it to inspect.
const fetchResolving = (response: Response) => {
  const fake = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fake)
  return fake
}

const upload = () => uploadPhoto(photo(), new AbortController().signal)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the request', () => {
  it('POSTs the original file as art_photo to /items, with the signal', async () => {
    const fake = fetchResolving(json({ id: ID, value_shown: VALUE }, 200))
    const file = photo()
    const signal = new AbortController().signal

    await uploadPhoto(file, signal)

    expect(fake).toHaveBeenCalledOnce()
    const [url, init] = fake.mock.calls[0]
    expect(url).toBe('/items')
    expect(init.method).toBe('POST')
    expect(init.signal).toBe(signal)
    expect(init.body).toBeInstanceOf(FormData)
    // The same File object, unchanged, under the schema's field name.
    expect((init.body as FormData).get('art_photo')).toBe(file)
  })

  it('sends X-Requested-With so IAP answers with a 401, and no Content-Type', async () => {
    const fake = fetchResolving(json({ id: ID, value_shown: VALUE }, 200))
    await upload()
    const headers = new Headers(fake.mock.calls[0][1].headers)
    expect(headers.get('X-Requested-With')).toBe('XMLHttpRequest')
    // The browser sets the multipart boundary; a hand-set Content-Type would break it.
    expect(headers.has('Content-Type')).toBe(false)
  })
})

describe('a 200', () => {
  it.each([VALUE, null])('becomes successfulResponse with the body (value %s)', async (value_shown) => {
    fetchResolving(json({ id: ID, value_shown }, 200))
    expect(await upload()).toEqual({ type: 'successfulResponse', id: ID, value_shown })
  })

  it('with a body that is not JSON becomes failedResponse, never a throw', async () => {
    fetchResolving(new Response('<html><body>Signed out</body></html>', { status: 200 }))
    expect(await upload()).toEqual({ type: 'failedResponse' })
  })
})

describe("IAP's 401", () => {
  it('becomes signedOut', async () => {
    fetchResolving(
      new Response('<html>IAP</html>', { status: 401, headers: { 'X-Goog-IAP-Generated-Response': 'true' } }),
    )
    expect(await upload()).toEqual({ type: 'signedOut' })
  })

  it('a 401 without the IAP header is a failed read', async () => {
    fetchResolving(json({ detail: 'Message from the server.' }, 401))
    expect(await upload()).toEqual({ type: 'failedResponse' })
  })
})

describe('split by status', () => {
  it.each([400, 413])("%i becomes uploadRejected with the server's detail", async (status) => {
    fetchResolving(json({ detail: 'Message from the server.' }, status))
    expect(await upload()).toEqual({ type: 'uploadRejected', errorMessage: 'Message from the server.' })
  })

  it.each([400, 413])('%i with a body that is not JSON is still uploadRejected, with the fallback', async (status) => {
    fetchResolving(new Response('<html><body>Bad Request</body></html>', { status }))
    expect(await upload()).toEqual({ type: 'uploadRejected', errorMessage: FALLBACK_MESSAGE })
  })

  it('400 with JSON but no string detail is uploadRejected with the fallback', async () => {
    fetchResolving(json({ detail: 5 }, 400))
    expect(await upload()).toEqual({ type: 'uploadRejected', errorMessage: FALLBACK_MESSAGE })
  })

  it.each([404, 409, 500, 502, 503])(
    '%i becomes failedResponse, which carries no message: read failed has fixed wording',
    async (status) => {
      fetchResolving(json({ detail: 'Message from the server.' }, status))
      expect(await upload()).toEqual({ type: 'failedResponse' })
    },
  )
})

describe('no response', () => {
  it('an aborted request becomes timeout', async () => {
    // Rejects only when its signal aborts, as the real fetch does.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('The operation was aborted.', 'AbortError')),
            )
          }),
      ),
    )
    const controller = new AbortController()

    const result = uploadPhoto(photo(), controller.signal)
    controller.abort()

    expect(await result).toEqual({ type: 'timeout' })
  })

  it('a network error, with no abort, becomes failedResponse', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await upload()).toEqual({ type: 'failedResponse' })
  })
})
