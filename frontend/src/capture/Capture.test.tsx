import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Capture } from './Capture'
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
// The confirm screens are a placeholder showing the status name until ConfirmStep.
const placeholder = (status: string) => screen.findByText(status, { selector: 'p' })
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
    expect(screen.getByLabelText(/open camera/i)).not.toHaveAttribute('capture')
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
    await placeholder('read')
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
    expect(await placeholder('read')).toBeInTheDocument()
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

    expect(await placeholder('read')).toBeInTheDocument()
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
    expect(screen.getByText('read', { selector: 'p' })).toBeInTheDocument()
    expect(vi.getTimerCount()).toBe(0)

    await act(() => vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS))
    expect(request.signal().aborted).toBe(false)
    expect(screen.getByText('read', { selector: 'p' })).toBeInTheDocument()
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
