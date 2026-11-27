import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { MessageStep } from './MessageStep'

type State = ComponentProps<typeof MessageStep>['state']

// Invented values, made at runtime: no code-shaped literals in tracked files.
const ID = crypto.randomUUID()
const VALUE = 'NOT-A-REAL-VALUE'
const DETAIL = 'A message from the server.'
const PHOTO = new File(['not a real photo'], 'label.jpg', { type: 'image/jpeg' })

const renderStep = (state: State) => {
  const callbacks = { onReset: vi.fn(), onTryAgain: vi.fn(), onPost: vi.fn(), onReload: vi.fn() }
  render(<MessageStep state={state} {...callbacks} />)
  return callbacks
}

const heading = () => screen.getByRole('heading', { level: 2 })
const buttonNames = () => screen.getAllByRole('button').map((button) => button.textContent)
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

describe.each<State>([{ status: 'failed', photo: PHOTO }, { status: 'timedOut', photo: PHOTO }])(
  'read failed ($status)',
  (state) => {
    it('says it couldn’t read the label, with fixed wording', () => {
      renderStep(state)
      expect(screen.getByText('Read failed')).toBeInTheDocument()
      expect(heading()).toHaveTextContent(/couldn.t read it/i)
      const first =
        state.status === 'timedOut' ? 'The read took too long.' : 'Something went wrong while reading the label.'
      expect(screen.getByText(`${first} Try again with the same photo, or retake it.`)).toBeInTheDocument()
    })

    it('shows the kept photo', () => {
      renderStep(state)
      expect(URL.createObjectURL).toHaveBeenCalledWith(PHOTO)
      expect(screen.getByRole('img', { name: 'The photo that will be sent again' })).toBeInTheDocument()
      expect(screen.getByText(/Your photo is kept/)).toBeInTheDocument()
    })

    it('offers Retake then Try again, each calling its own', () => {
      const { onReset, onTryAgain } = renderStep(state)
      expect(buttonNames()).toEqual(['Retake', 'Try again'])
      click('Try again')
      expect(onTryAgain).toHaveBeenCalledOnce()
      click('Retake')
      expect(onReset).toHaveBeenCalledOnce()
    })
  },
)

describe('unsupported', () => {
  it("shows the server's detail, and only Take a new photo", () => {
    const { onReset, onTryAgain } = renderStep({ status: 'unsupported', errorMessage: DETAIL })
    expect(heading()).toHaveTextContent(/can.t use this photo/i)
    expect(screen.getByText(DETAIL)).toBeInTheDocument()
    expect(buttonNames()).toEqual(['Take a new photo'])
    click('Take a new photo')
    expect(onReset).toHaveBeenCalledOnce()
    expect(onTryAgain).not.toHaveBeenCalled()
  })
})

describe('empty', () => {
  it('offers a retake and never says there is no number', () => {
    const { onReset } = renderStep({ status: 'empty' })
    expect(heading()).toHaveTextContent(/no number from this photo/i)
    expect(screen.getByText(/didn.t get an ART number from this photo/)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/has no ART number|there is no ART number|no ART number exists/i)
    expect(buttonNames()).toEqual(['Take a new photo'])
    click('Take a new photo')
    expect(onReset).toHaveBeenCalledOnce()
  })
})

describe('downtime', () => {
  it('says to type it in, and offers only Next label', () => {
    const { onReset } = renderStep({ status: 'downtime', errorMessage: null })
    expect(screen.getByText('Read failed again')).toBeInTheDocument()
    expect(heading()).toHaveTextContent(/type this one in/i)
    expect(screen.getByText(/downtime log, not the hand log/)).toBeInTheDocument()
    expect(buttonNames()).toEqual(['Next label'])
    click('Next label')
    expect(onReset).toHaveBeenCalledOnce()
  })

  it("adds a rejected upload's detail as a line of its own", () => {
    renderStep({ status: 'downtime', errorMessage: DETAIL })
    expect(screen.getByText(DETAIL).tagName).toBe('P')
  })
})

describe('saved', () => {
  it('quotes the final value, and offers Next label', () => {
    const { onReset } = renderStep({ status: 'saved', final_value: VALUE })
    expect(heading()).toHaveTextContent(/in the sheet/i)
    expect(screen.getByText(VALUE).closest('p')).toHaveTextContent(`${VALUE} was added to the Sheet.`)
    expect(buttonNames()).toEqual(['Next label'])
    click('Next label')
    expect(onReset).toHaveBeenCalledOnce()
  })
})

describe('check the Sheet', () => {
  it('asks to check, quotes the value, and offers Next label then Post to Sheet', () => {
    const { onPost, onReset } = renderStep({ status: 'checkSheet', id: ID, final_value: VALUE, errorMessage: null })
    expect(heading()).toHaveTextContent(/check the sheet/i)
    expect(screen.getByText(/If it isn.t there, tap Post to Sheet\./)).toBeInTheDocument()
    expect(screen.getByText(VALUE).closest('p')).toHaveTextContent(`Look for ${VALUE}.`)
    expect(buttonNames()).toEqual(['Next label', 'Post to Sheet'])
    click('Post to Sheet')
    expect(onPost).toHaveBeenCalledOnce()
    click('Next label')
    expect(onReset).toHaveBeenCalledOnce()
  })

  it('shows the added line after a Post to Sheet', () => {
    renderStep({ status: 'checkSheet', id: ID, final_value: VALUE, errorMessage: DETAIL })
    expect(screen.getByText(DETAIL)).toBeInTheDocument()
  })

  it('while posting, both buttons are disabled and call nothing', () => {
    const { onPost, onReset } = renderStep({ status: 'posting', id: ID, final_value: VALUE })
    expect(heading()).toHaveTextContent(/check the sheet/i)
    expect(screen.getByRole('button', { name: 'Posting…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next label' })).toBeDisabled()
    click('Posting…')
    click('Next label')
    expect(onPost).not.toHaveBeenCalled()
    expect(onReset).not.toHaveBeenCalled()
  })
})

describe('signed out', () => {
  it('says the sign-in expired, and Reload calls onReload', () => {
    const { onReload, onReset } = renderStep({ status: 'signedOut' })
    expect(heading()).toHaveTextContent(/sign in again/i)
    expect(screen.getByText(/Your sign-in has expired\./)).toBeInTheDocument()
    expect(buttonNames()).toEqual(['Reload'])
    click('Reload')
    expect(onReload).toHaveBeenCalledOnce()
    expect(onReset).not.toHaveBeenCalled()
  })
})
