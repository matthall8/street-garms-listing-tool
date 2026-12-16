import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Capture } from './Capture'
import { CONFIRM_TIMEOUT_MS } from './api/confirm'
import { FALLBACK_MESSAGE } from './api/requests'
import { READ_SLOW_MS, UPLOAD_TIMEOUT_MS } from './api/upload'

// Invented values, made at runtime: no code-shaped literals in tracked files.
const ID = crypto.randomUUID()
const VALUE = 'NOT-A-REAL-VALUE'
const READING = 'Reading the ART number…'
const SLOW = "Still reading, this one's taking longer"

const photo = () => new File(['x'], 'label.jpg', { type: 'image/jpeg' })
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status })

const choose = (file: File) =>
  fireEvent.change(screen.getByLabelText(/open camera/i), { target: { files: [file] } })
const read = () => fireEvent.click(screen.getByRole('button', { name: 'Read label' }))
const chooseAndRead = (file = photo()) => {
  choose(file)
  read()
}
// The confirm screen, showing the value the read returned.
const confirmScreen = () => screen.findByRole('button', { name: 'Confirm' })
// A message screen, found by its heading.
const titled = (name: RegExp) => screen.findByRole('heading', { level: 2, name })
const COULDNT_READ = /couldn.t read it/i
const TIMED_OUT = 'The read took too long. Try again with the same photo, or retake it.'

// A fetch that answers with `response` at once.
const fetchResolving = (response: Response) => {
  const fake = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fake)
  return fake
}

// A fetch that stays pending until the test calls `respond`, and rejects only
// when its signal aborts, as the real fetch does.
const fetchPending = () => {
  let respond: (response: Response) => void = () => {}
  const fake = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        respond = resolve
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted.', 'AbortError')),
        )
      }),
  )
  vi.stubGlobal('fetch', fake)
  return {
    fake,
    signal: () => (fake.mock.calls[0][1] as RequestInit).signal as AbortSignal,
    respond: (response: Response) => respond(response),
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('idle', () => {
  it('shows the camera input and no Read label', () => {
    render(<Capture />)
    expect(screen.getByLabelText(/open camera/i)).toHaveAttribute('type', 'file')
    expect(screen.getByLabelText(/open camera/i)).toHaveAttribute('capture', 'environment')
    expect(screen.queryByRole('button', { name: 'Read label' })).not.toBeInTheDocument()
  })

  it('an empty File stays on idle and sends nothing', () => {
    const fake = fetchResolving(json({ id: ID, value_shown: VALUE }, 200))
    render(<Capture />)
    choose(new File([], ''))
    expect(screen.getByLabelText(/open camera/i)).toBeInTheDocument()
    expect(fake).not.toHaveBeenCalled()
  })
})

describe('preview', () => {
  it('a chosen photo shows with Read label, and nothing is sent yet', () => {
    const fake = fetchResolving(json({ id: ID, value_shown: VALUE }, 200))
    render(<Capture />)
    choose(photo())
    expect(screen.getByRole('img', { name: 'Attached photo of the label' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Read label' })).toBeEnabled()
    expect(fake).not.toHaveBeenCalled()
  })

  it('Retake goes back to the camera and sends nothing', () => {
    const fake = fetchResolving(json({ id: ID, value_shown: VALUE }, 200))
    render(<Capture />)
    choose(photo())
    fireEvent.click(screen.getByRole('button', { name: 'Retake' }))
    expect(screen.getByLabelText(/open camera/i)).toBeInTheDocument()
    expect(fake).not.toHaveBeenCalled()
  })
})

describe('Read label', () => {
  it('shows reading while the request is in flight', () => {
    fetchPending()
    render(<Capture />)
    chooseAndRead()
    expect(screen.getByRole('status')).toHaveTextContent(READING)
    expect(screen.getByRole('button', { name: 'Reading…' })).toBeDisabled()
  })

  it('sends the chosen File itself', async () => {
    const fake = fetchResolving(json({ id: ID, value_shown: VALUE }, 200))
    const file = photo()
    render(<Capture />)
    chooseAndRead(file)
    await confirmScreen()
    expect(((fake.mock.calls[0][1] as RequestInit).body as FormData).get('art_photo')).toBe(file)
  })

  it('a second tap sends no second request', () => {
    const request = fetchPending()
    render(<Capture />)
    chooseAndRead()
    fireEvent.click(screen.getByRole('button', { name: 'Reading…' }))
    expect(request.fake).toHaveBeenCalledOnce()
  })
})

describe('the read comes back', () => {
  it('a value reaches the confirm screen', async () => {
    fetchResolving(json({ id: ID, value_shown: VALUE }, 200))
    render(<Capture />)
    chooseAndRead()
    expect(await confirmScreen()).toBeInTheDocument()
  })

  it.each([
    ['an empty read', json({ id: ID, value_shown: null }, 200), /no number from this photo/i],
    ['a 400', json({ detail: 'Message from the server.' }, 400), /can.t use this photo/i],
    ['a 413', json({ detail: 'Message from the server.' }, 413), /can.t use this photo/i],
    ['a 502', json({ detail: 'Message from the server.' }, 502), COULDNT_READ],
    [
      "IAP's 401",
      new Response(null, { status: 401, headers: { 'X-Goog-IAP-Generated-Response': 'true' } }),
      /sign in again/i,
    ],
  ])('%s reaches the screen titled %s', async (_name, response, heading) => {
    fetchResolving(response)
    render(<Capture />)
    chooseAndRead()
    expect(await titled(heading)).toBeInTheDocument()
  })

  it("a rejected upload shows the server's detail", async () => {
    fetchResolving(json({ detail: 'Message from the server.' }, 413))
    render(<Capture />)
    chooseAndRead()
    expect(await screen.findByText('Message from the server.')).toBeInTheDocument()
  })

  it('a failed read shows fixed wording, not the server’s detail', async () => {
    fetchResolving(json({ detail: 'Message from the server.' }, 502))
    render(<Capture />)
    chooseAndRead()
    await titled(COULDNT_READ)
    expect(screen.queryByText('Message from the server.')).not.toBeInTheDocument()
  })

  it('a network error reaches read failed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    render(<Capture />)
    chooseAndRead()
    expect(await titled(COULDNT_READ)).toBeInTheDocument()
  })

  it('a second failure in a row, after a retake, reaches downtime, which offers no Try again', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: 'x' }, 502)))
    render(<Capture />)
    chooseAndRead()
    await titled(COULDNT_READ)
    fireEvent.click(screen.getByRole('button', { name: 'Retake' }))
    chooseAndRead()
    expect(await titled(/type this one in/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })
})

describe('after a failed read', () => {
  it('Try again sends the same File again, as a new request', async () => {
    const fake = vi
      .fn()
      .mockResolvedValueOnce(json({ detail: 'x' }, 502))
      .mockResolvedValueOnce(json({ id: ID, value_shown: VALUE }, 200))
    vi.stubGlobal('fetch', fake)
    const file = photo()
    render(<Capture />)
    chooseAndRead(file)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))

    expect(await confirmScreen()).toBeInTheDocument()
    expect(fake).toHaveBeenCalledTimes(2)
    const sent = fake.mock.calls.map(([, init]) => (init.body as FormData).get('art_photo'))
    expect(sent[0]).toBe(file)
    expect(sent[1]).toBe(file)
  })

  it('Retake goes back to the camera', async () => {
    fetchResolving(json({ detail: 'x' }, 502))
    render(<Capture />)
    chooseAndRead()
    fireEvent.click(await screen.findByRole('button', { name: 'Retake' }))
    expect(screen.getByLabelText(/open camera/i)).toBeInTheDocument()
  })

  it('Take a new photo, from unsupported, goes back to the camera', async () => {
    fetchResolving(json({ detail: 'x' }, 400))
    render(<Capture />)
    chooseAndRead()
    fireEvent.click(await screen.findByRole('button', { name: 'Take a new photo' }))
    expect(screen.getByLabelText(/open camera/i)).toBeInTheDocument()
  })
})

describe('the 2-minute limit', () => {
  it('is 120,000 ms (ADR-0008, D2)', () => {
    expect(UPLOAD_TIMEOUT_MS).toBe(120_000)
  })

  it('aborts at 120,000 ms, not before, and the timed-out screen offers Retake and Try again', async () => {
    vi.useFakeTimers()
    const request = fetchPending()
    render(<Capture />)
    chooseAndRead()

    await act(() => vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS - 1))
    expect(request.signal().aborted).toBe(false)
    expect(screen.getByRole('status')).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(request.signal().aborted).toBe(true)
    expect(screen.getByRole('heading', { level: 2, name: COULDNT_READ })).toBeInTheDocument()
    expect(screen.getByText(TIMED_OUT)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retake' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })

  it('a response before the limit clears both timers, so nothing fires later', async () => {
    vi.useFakeTimers()
    const request = fetchPending()
    render(<Capture />)
    chooseAndRead()

    await act(() => vi.advanceTimersByTimeAsync(10_000))
    await act(async () => {
      request.respond(json({ id: ID, value_shown: VALUE }, 200))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument()
    expect(vi.getTimerCount()).toBe(0)

    await act(() => vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS))
    expect(request.signal().aborted).toBe(false)
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument()
  })
})

describe('the slow line', () => {
  it('is 30,000 ms', () => {
    expect(READ_SLOW_MS).toBe(30_000)
  })

  it('switches at 30,000 ms, not before, while the request keeps running', async () => {
    vi.useFakeTimers()
    const request = fetchPending()
    render(<Capture />)
    chooseAndRead()

    await act(() => vi.advanceTimersByTimeAsync(READ_SLOW_MS - 1))
    expect(screen.getByRole('status')).toHaveTextContent(READING)

    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(screen.getByRole('status')).toHaveTextContent(SLOW)
    expect(request.signal().aborted).toBe(false)
    expect(screen.getByRole('button', { name: 'Reading…' })).toBeDisabled()
  })
})

// A fetch that answers each request in turn with the next response.
const fetchInTurn = (...responses: Response[]) => {
  const fake = vi.fn()
  for (const response of responses) fake.mockResolvedValueOnce(response)
  vi.stubGlobal('fetch', fake)
  return fake
}
const READ = () => json({ id: ID, value_shown: VALUE }, 200)
const sheet = (outcome: 'sent' | 'failed' | 'unknown') => json({ sheet: outcome }, 200)
// The request the test made, as the component sent it.
const request = (fake: ReturnType<typeof vi.fn>, n: number) => {
  const [url, init] = fake.mock.calls[n] as [string, RequestInit]
  return { url, init, body: init.body === undefined ? undefined : JSON.parse(init.body as string) }
}
const readThenConfirmScreen = async () => {
  render(<Capture />)
  chooseAndRead()
  await confirmScreen()
}
const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

describe('the confirm screen', () => {
  it('shows the value the read returned', async () => {
    fetchInTurn(READ())
    await readThenConfirmScreen()
    expect(screen.getByText(VALUE)).toBeInTheDocument()
  })

  it('Retake goes back to the camera and sends nothing more', async () => {
    const fake = fetchInTurn(READ())
    await readThenConfirmScreen()
    fireEvent.click(screen.getByRole('button', { name: 'Retake' }))
    expect(screen.getByLabelText(/open camera/i)).toBeInTheDocument()
    expect(fake).toHaveBeenCalledOnce()
  })
})

describe('Confirm', () => {
  it('unedited, sends the value shown to this item’s confirm route, and sent reaches saved', async () => {
    const fake = fetchInTurn(READ(), sheet('sent'))
    await readThenConfirmScreen()
    confirm()
    expect(await screen.findByRole('heading', { level: 2, name: /in the sheet/i })).toBeInTheDocument()
    const sent = request(fake, 1)
    expect(sent.url).toBe(`/items/${ID}/confirm`)
    expect(sent.init.method).toBe('POST')
    expect(sent.body).toStrictEqual({ final_value: VALUE })
  })

  it('edited, sends exactly what was typed, and saved quotes it', async () => {
    const typed = '  not-a-real-edit '
    const fake = fetchInTurn(READ(), sheet('sent'))
    await readThenConfirmScreen()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'ART number' }), { target: { value: typed } })
    confirm()
    await screen.findByRole('heading', { level: 2, name: /in the sheet/i })
    expect(request(fake, 1).body).toStrictEqual({ final_value: typed })
    expect(screen.getByText(typed.trim(), { exact: false })).toBeInTheDocument()
  })

  it('Reset puts the value shown back, and that is what is sent', async () => {
    const fake = fetchInTurn(READ(), sheet('sent'))
    await readThenConfirmScreen()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'ART number' }), { target: { value: 'something else' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(screen.getByRole('textbox', { name: 'ART number' })).toHaveValue(VALUE)
    confirm()
    await screen.findByRole('heading', { level: 2, name: /in the sheet/i })
    expect(request(fake, 1).body).toStrictEqual({ final_value: VALUE })
  })

  it('while saving, a second tap sends no second request', async () => {
    const fake = vi.fn().mockResolvedValueOnce(READ()).mockReturnValueOnce(new Promise(() => {}))
    vi.stubGlobal('fetch', fake)
    await readThenConfirmScreen()
    confirm()
    const saving = screen.getByRole('button', { name: 'Saving…' })
    expect(saving).toBeDisabled()
    fireEvent.click(saving)
    expect(fake).toHaveBeenCalledTimes(2)
  })

  it.each(['failed', 'unknown'] as const)('%s reaches check the Sheet, quoting the value', async (outcome) => {
    fetchInTurn(READ(), sheet(outcome))
    await readThenConfirmScreen()
    confirm()
    expect(await screen.findByRole('heading', { level: 2, name: /check the sheet/i })).toBeInTheDocument()
    expect(screen.getByText(VALUE).closest('p')).toHaveTextContent(`Look for ${VALUE}.`)
  })

  it("a 400 stays, with the server's message inline and Confirm enabled again", async () => {
    const fake = fetchInTurn(READ(), json({ detail: 'Enter the ART number.' }, 400), sheet('sent'))
    await readThenConfirmScreen()
    confirm()
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the ART number.')
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled()
    confirm()
    await screen.findByRole('heading', { level: 2, name: /in the sheet/i })
    expect(fake).toHaveBeenCalledTimes(3)
  })

  it('a 409 leaves only Next label, which goes back to the camera', async () => {
    fetchInTurn(READ(), json({ detail: 'Already confirmed.' }, 409))
    await readThenConfirmScreen()
    confirm()
    fireEvent.click(await screen.findByRole('button', { name: 'Next label' }))
    expect(screen.getByLabelText(/open camera/i)).toBeInTheDocument()
  })
})

describe('the 30-second confirm limit', () => {
  it('is 30,000 ms', () => {
    expect(CONFIRM_TIMEOUT_MS).toBe(30_000)
  })

  it('aborts at 30,000 ms, not before, then shows the fallback inline with Confirm enabled', async () => {
    vi.useFakeTimers()
    const read = vi.fn().mockResolvedValueOnce(READ())
    let confirmSignal: AbortSignal | undefined
    read.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          confirmSignal = init.signal ?? undefined
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }),
    )
    vi.stubGlobal('fetch', read)
    render(<Capture />)
    chooseAndRead()
    await act(() => vi.advanceTimersByTimeAsync(0))
    confirm()

    await act(() => vi.advanceTimersByTimeAsync(CONFIRM_TIMEOUT_MS - 1))
    expect(confirmSignal?.aborted).toBe(false)
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()

    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(confirmSignal?.aborted).toBe(true)
    expect(screen.getByRole('alert')).toHaveTextContent(FALLBACK_MESSAGE)
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('Post to Sheet', () => {
  const toCheckTheSheet = async (...after: Response[]) => {
    const fake = fetchInTurn(READ(), sheet('failed'), ...after)
    await readThenConfirmScreen()
    confirm()
    await screen.findByRole('heading', { level: 2, name: /check the sheet/i })
    return fake
  }
  const post = () => fireEvent.click(screen.getByRole('button', { name: 'Post to Sheet' }))

  it("posts to this item's route with no body, and sent reaches saved", async () => {
    const fake = await toCheckTheSheet(sheet('sent'))
    post()
    expect(await screen.findByRole('heading', { level: 2, name: /in the sheet/i })).toBeInTheDocument()
    const sent = request(fake, 2)
    expect(sent.url).toBe(`/items/${ID}/post-to-sheet`)
    expect(sent.init.method).toBe('POST')
    expect(sent.body).toBeUndefined()
  })

  it("failed stays on check the Sheet, with the “couldn't confirm it either” line", async () => {
    await toCheckTheSheet(sheet('failed'))
    post()
    expect(await screen.findByText("Post to Sheet couldn't confirm it either.")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Post to Sheet' })).toBeEnabled()
  })

  it("an error stays on check the Sheet, with the server's message as the line", async () => {
    await toCheckTheSheet(json({ detail: 'The final value couldn’t be loaded.' }, 502))
    post()
    expect(await screen.findByText('The final value couldn’t be loaded.')).toBeInTheDocument()
  })

  it('while posting, both buttons are disabled and a second tap sends nothing', async () => {
    const fake = vi
      .fn()
      .mockResolvedValueOnce(READ())
      .mockResolvedValueOnce(sheet('failed'))
      .mockReturnValueOnce(new Promise(() => {}))
    vi.stubGlobal('fetch', fake)
    await readThenConfirmScreen()
    confirm()
    await screen.findByRole('heading', { level: 2, name: /check the sheet/i })
    post()
    expect(screen.getByRole('button', { name: 'Posting…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next label' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Posting…' }))
    expect(fake).toHaveBeenCalledTimes(3)
  })

  it('Next label goes back to the camera', async () => {
    await toCheckTheSheet()
    fireEvent.click(screen.getByRole('button', { name: 'Next label' }))
    expect(screen.getByLabelText(/open camera/i)).toBeInTheDocument()
  })
})

// A fetch that answers the given responses at once, then keeps the next
// request pending until the test responds, rejecting only when its signal aborts.
const fetchThenPending = (...ready: Response[]) => {
  let respond: (response: Response) => void = () => {}
  let signal: AbortSignal | undefined
  const fake = vi.fn()
  for (const response of ready) fake.mockResolvedValueOnce(response)
  fake.mockImplementationOnce(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        respond = resolve
        signal = init.signal ?? undefined
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      }),
  )
  vi.stubGlobal('fetch', fake)
  return { fake, respond: (response: Response) => respond(response), signal: () => signal }
}
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const titledNow = (name: RegExp) => screen.getByRole('heading', { level: 2, name })

describe('an answer before the 30-second limit', () => {
  it('to a confirm, clears its timer, so nothing aborts later', async () => {
    vi.useFakeTimers()
    const request = fetchThenPending(READ())
    render(<Capture />)
    chooseAndRead()
    await settle()
    confirm()
    await settle(10_000)
    expect(vi.getTimerCount()).toBe(1)

    request.respond(sheet('sent'))
    await settle()
    expect(titledNow(/in the sheet/i)).toBeInTheDocument()
    expect(vi.getTimerCount()).toBe(0)
    await settle(CONFIRM_TIMEOUT_MS)
    expect(request.signal()?.aborted).toBe(false)
  })

  it('to a Post to Sheet, clears its timer, so nothing aborts later', async () => {
    vi.useFakeTimers()
    const request = fetchThenPending(READ(), sheet('failed'))
    render(<Capture />)
    chooseAndRead()
    await settle()
    confirm()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Post to Sheet' }))
    await settle(10_000)
    expect(vi.getTimerCount()).toBe(1)

    request.respond(sheet('sent'))
    await settle()
    expect(titledNow(/in the sheet/i)).toBeInTheDocument()
    expect(vi.getTimerCount()).toBe(0)
    await settle(CONFIRM_TIMEOUT_MS)
    expect(request.signal()?.aborted).toBe(false)
  })
})

describe('the 30-second Post to Sheet limit', () => {
  it('aborts at 30,000 ms, not before, then shows the fallback line with both buttons enabled again', async () => {
    vi.useFakeTimers()
    const request = fetchThenPending(READ(), sheet('failed'))
    render(<Capture />)
    chooseAndRead()
    await settle()
    confirm()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Post to Sheet' }))

    await settle(CONFIRM_TIMEOUT_MS - 1)
    expect(request.signal()?.aborted).toBe(false)
    expect(screen.getByRole('button', { name: 'Posting…' })).toBeDisabled()

    await settle(1)
    expect(request.signal()?.aborted).toBe(true)
    expect(titledNow(/check the sheet/i)).toBeInTheDocument()
    expect(screen.getByText(FALLBACK_MESSAGE)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Post to Sheet' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Next label' })).toBeEnabled()
  })
})
