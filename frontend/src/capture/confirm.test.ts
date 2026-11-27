import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONFIRM_TIMEOUT_MS, confirmItem, postToSheet } from './confirm'
import { FALLBACK_MESSAGE } from './requests'

// Invented values, made at runtime: no code-shaped literals in tracked files.
const ID = crypto.randomUUID()
const VALUE = 'NOT-A-REAL-VALUE'
const DETAIL = 'Message from the server.'
const IAP_401 = () => new Response('<html>IAP</html>', { status: 401, headers: { 'X-Goog-IAP-Generated-Response': 'true' } })

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status })

// Installs a fake fetch that resolves to `response`, and returns it to inspect.
const fetchResolving = (response: Response) => {
  const fake = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fake)
  return fake
}

// A fetch that rejects only when its signal aborts, as the real one does.
const fetchHanging = () =>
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

const signal = () => new AbortController().signal
const confirm = (finalValue = VALUE) => confirmItem(ID, finalValue, signal())
const post = () => postToSheet(ID, signal())

afterEach(() => {
  vi.unstubAllGlobals()
})

it('the client limit is 30 s', () => {
  expect(CONFIRM_TIMEOUT_MS).toBe(30_000)
})

describe('confirmItem: the request', () => {
  it('POSTs to the item’s confirm route, with the signal', async () => {
    const fake = fetchResolving(json({ sheet: 'sent' }, 200))
    const s = signal()
    await confirmItem(ID, VALUE, s)
    expect(fake).toHaveBeenCalledOnce()
    const [url, init] = fake.mock.calls[0]
    expect(url).toBe(`/items/${ID}/confirm`)
    expect(init.method).toBe('POST')
    expect(init.signal).toBe(s)
  })

  it.each([VALUE, '  not-a-real-value ', '', 'NOT?A?REAL'])(
    'the body is only {final_value}, exactly as entered (%j)',
    async (finalValue) => {
      const fake = fetchResolving(json({ sheet: 'sent' }, 200))
      await confirm(finalValue)
      expect(JSON.parse(fake.mock.calls[0][1].body)).toStrictEqual({ final_value: finalValue })
    },
  )

  it('sends JSON with X-Requested-With', async () => {
    const fake = fetchResolving(json({ sheet: 'sent' }, 200))
    await confirm()
    const headers = new Headers(fake.mock.calls[0][1].headers)
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(headers.get('X-Requested-With')).toBe('XMLHttpRequest')
  })
})

describe('confirmItem: the response', () => {
  it.each(['sent', 'failed', 'unknown'] as const)('a 200 becomes confirmAnswered (%s)', async (sheet) => {
    fetchResolving(json({ sheet }, 200))
    expect(await confirm()).toEqual({ type: 'confirmAnswered', sheet })
  })

  it("IAP's 401 becomes signedOut", async () => {
    fetchResolving(IAP_401())
    expect(await confirm()).toEqual({ type: 'signedOut' })
  })

  it.each([
    [400, 'stay'],
    [404, 'retake'],
    [409, 'nextLabel'],
    [502, 'stay'],
    [500, 'stay'],
    [401, 'stay'],
  ] as const)("%i becomes confirmFailed with the server's detail, then %s", async (status, then) => {
    fetchResolving(json({ detail: DETAIL }, status))
    expect(await confirm()).toEqual({ type: 'confirmFailed', error: { errorMessage: DETAIL, then } })
  })

  it('an error page that is not JSON gets the fallback, never the raw body', async () => {
    fetchResolving(new Response('<html><body>Service Unavailable</body></html>', { status: 503 }))
    expect(await confirm()).toEqual({ type: 'confirmFailed', error: { errorMessage: FALLBACK_MESSAGE, then: 'stay' } })
  })

  it('a 200 that is not JSON gets the fallback and stays', async () => {
    fetchResolving(new Response('<html>Sign in</html>', { status: 200 }))
    expect(await confirm()).toEqual({ type: 'confirmFailed', error: { errorMessage: FALLBACK_MESSAGE, then: 'stay' } })
  })

  it('an abort (the 30 s limit) gets the fallback and stays, like a network error', async () => {
    fetchHanging()
    const controller = new AbortController()
    const result = confirmItem(ID, VALUE, controller.signal)
    controller.abort()
    expect(await result).toEqual({ type: 'confirmFailed', error: { errorMessage: FALLBACK_MESSAGE, then: 'stay' } })
  })

  it('a network error gets the fallback and stays', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await confirm()).toEqual({ type: 'confirmFailed', error: { errorMessage: FALLBACK_MESSAGE, then: 'stay' } })
  })
})

describe('postToSheet: the request', () => {
  it('POSTs to the item’s post-to-sheet route with no body, with the signal', async () => {
    const fake = fetchResolving(json({ sheet: 'sent' }, 200))
    const s = signal()
    await postToSheet(ID, s)
    expect(fake).toHaveBeenCalledOnce()
    const [url, init] = fake.mock.calls[0]
    expect(url).toBe(`/items/${ID}/post-to-sheet`)
    expect(init.method).toBe('POST')
    expect(init.signal).toBe(s)
    // No body: no value from the browser can reach the Sheet.
    expect(init.body).toBeUndefined()
  })

  it('sends X-Requested-With and no Content-Type', async () => {
    const fake = fetchResolving(json({ sheet: 'sent' }, 200))
    await post()
    const headers = new Headers(fake.mock.calls[0][1].headers)
    expect(headers.get('X-Requested-With')).toBe('XMLHttpRequest')
    expect(headers.has('Content-Type')).toBe(false)
  })
})

describe('postToSheet: the response', () => {
  it.each(['sent', 'failed', 'unknown'] as const)('a 200 becomes postAnswered (%s)', async (sheet) => {
    fetchResolving(json({ sheet }, 200))
    expect(await post()).toEqual({ type: 'postAnswered', sheet })
  })

  it("IAP's 401 becomes signedOut", async () => {
    fetchResolving(IAP_401())
    expect(await post()).toEqual({ type: 'signedOut' })
  })

  it.each([404, 409, 502])("%i becomes postFailed with the server's detail", async (status) => {
    fetchResolving(json({ detail: DETAIL }, status))
    expect(await post()).toEqual({ type: 'postFailed', errorMessage: DETAIL })
  })

  it('an error page that is not JSON gets the fallback', async () => {
    fetchResolving(new Response('<html><body>Bad Gateway</body></html>', { status: 502 }))
    expect(await post()).toEqual({ type: 'postFailed', errorMessage: FALLBACK_MESSAGE })
  })

  it('an abort (the 30 s limit) gets the fallback', async () => {
    fetchHanging()
    const controller = new AbortController()
    const result = postToSheet(ID, controller.signal)
    controller.abort()
    expect(await result).toEqual({ type: 'postFailed', errorMessage: FALLBACK_MESSAGE })
  })

  it('a network error gets the fallback', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await post()).toEqual({ type: 'postFailed', errorMessage: FALLBACK_MESSAGE })
  })
})
