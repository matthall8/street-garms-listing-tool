import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ConfirmError } from '../state'
import { ConfirmStep } from './ConfirmStep'

type State = ComponentProps<typeof ConfirmStep>['state']

// Invented values, made at runtime: no code-shaped literals in tracked files.
const ID = crypto.randomUUID()
const VALUE = 'NOT-A-REAL-VALUE'
const DRAFT = 'NOT-A-REAL-DRAFT'
const PHOTO = new File(['not a real photo'], 'label.jpg', { type: 'image/jpeg' })

const STAY: ConfirmError = { errorMessage: 'Replace each ? with the character on the label.', then: 'stay' }
const NEXT_LABEL: ConfirmError = { errorMessage: 'Already confirmed.', then: 'nextLabel' }
const RETAKE: ConfirmError = { errorMessage: 'That item wasn’t found.', then: 'retake' }

const read = (error: ConfirmError | null = null): State =>
  ({ status: 'read', id: ID, value_shown: VALUE, photo: PHOTO, error })
const editing = (draft = DRAFT, error: ConfirmError | null = null): State =>
  ({ status: 'editing', id: ID, value_shown: VALUE, photo: PHOTO, draft, error })
const confirming = (draft: string | null): State =>
  ({ status: 'confirming', id: ID, value_shown: VALUE, photo: PHOTO, draft })

const renderStep = (state: State) => {
  const callbacks = {
    onEdit: vi.fn(),
    onConfirm: vi.fn(),
    onDraftChange: vi.fn(),
    onDraftReset: vi.fn(),
    onReset: vi.fn(),
  }
  render(<ConfirmStep state={state} {...callbacks} />)
  return callbacks
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const noButton = (name: string | RegExp) => expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
const input = () => screen.getByRole('textbox', { name: 'ART number' })

describe.each([read(), editing(), confirming(null), confirming(DRAFT)])('every state ($status)', (state) => {
  it('shows the photo strip and the ART number label', () => {
    renderStep(state)
    expect(screen.getByRole('img', { name: 'Attached photo of the label' })).toBeInTheDocument()
    expect(screen.getByText('ART number')).toBeInTheDocument()
  })

  it('shows no badge, character picker or anything else derived from the read', () => {
    renderStep(state)
    expect(document.body).not.toHaveTextContent(/clean read|unclear characters|position \d|pick the character/i)
  })
})

describe('read', () => {
  it('shows the value shown read-only, with no input or helper line', () => {
    renderStep(read())
    expect(screen.getByText(VALUE)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByText(/Type it exactly as printed/)).not.toBeInTheDocument()
  })

  it('Edit, Confirm and Retake each call their own', () => {
    const callbacks = renderStep(read())
    fireEvent.click(button('Edit'))
    expect(callbacks.onEdit).toHaveBeenCalledOnce()
    fireEvent.click(button('Confirm'))
    expect(callbacks.onConfirm).toHaveBeenCalledOnce()
    fireEvent.click(button('Retake'))
    expect(callbacks.onReset).toHaveBeenCalledOnce()
    expect(callbacks.onDraftReset).not.toHaveBeenCalled()
  })

  it('Tap to zoom opens the photo full screen, and a tap closes it', () => {
    renderStep(read())
    expect(screen.queryByRole('img', { name: 'Attached photo of the label, zoomed' })).not.toBeInTheDocument()
    fireEvent.click(button(/tap to zoom/i))
    const zoomed = screen.getByRole('img', { name: 'Attached photo of the label, zoomed' })
    fireEvent.click(zoomed)
    expect(screen.queryByRole('img', { name: 'Attached photo of the label, zoomed' })).not.toBeInTheDocument()
  })
})

describe('editing', () => {
  it('shows an input holding the draft, focused, with the helper line', () => {
    renderStep(editing())
    expect(input()).toHaveValue(DRAFT)
    expect(input()).toHaveFocus()
    expect(screen.getByText('Type it exactly as printed after “Art.”')).toBeInTheDocument()
  })

  it('turns off everything on the phone that could change what is typed', () => {
    renderStep(editing())
    expect(input()).toHaveAttribute('autocomplete', 'off')
    expect(input()).toHaveAttribute('autocorrect', 'off')
    expect(input()).toHaveAttribute('autocapitalize', 'off')
    expect(input()).toHaveAttribute('spellcheck', 'false')
  })

  it.each(['  not-a-real-value ', '', 'NOT?A?REAL'])('passes up exactly what is typed (%j)', (typed) => {
    const { onDraftChange } = renderStep(editing())
    fireEvent.change(input(), { target: { value: typed } })
    expect(onDraftChange).toHaveBeenCalledExactlyOnceWith(typed)
  })

  it('Reset calls onDraftReset, and Confirm onConfirm', () => {
    const callbacks = renderStep(editing())
    noButton('Edit')
    fireEvent.click(button('Reset'))
    expect(callbacks.onDraftReset).toHaveBeenCalledOnce()
    fireEvent.click(button('Confirm'))
    expect(callbacks.onConfirm).toHaveBeenCalledOnce()
  })

  it.each(['', '   ', 'NOT?A?REAL'])('Confirm is never disabled for the value (%j)', (draft) => {
    renderStep(editing(draft))
    expect(button('Confirm')).toBeEnabled()
  })
})

describe('confirming: every button disabled until the server answers', () => {
  it('from read: shows the value shown, Edit and Retake disabled, Saving… busy', () => {
    const callbacks = renderStep(confirming(null))
    expect(screen.getByText(VALUE)).toBeInTheDocument()
    expect(button('Edit')).toBeDisabled()
    expect(button('Retake')).toBeDisabled()
    expect(button('Saving…')).toBeDisabled()
    fireEvent.click(button('Edit'))
    fireEvent.click(button('Retake'))
    fireEvent.click(button('Saving…'))
    for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled()
  })

  it('from editing: shows the draft being sent, and Reset disabled', () => {
    renderStep(confirming(DRAFT))
    expect(screen.getByText(DRAFT)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(button('Reset')).toBeDisabled()
    noButton('Edit')
  })
})

describe('a refused confirm', () => {
  it.each([read(STAY), editing(DRAFT, STAY)])('that stays ($status): the message inline, the same buttons', (state) => {
    const { onConfirm } = renderStep(state)
    expect(screen.getByRole('alert')).toHaveTextContent(STAY.errorMessage)
    expect(button('Retake')).toBeEnabled()
    fireEvent.click(button('Confirm'))
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it('after a 409: the message, and only Next label', () => {
    const { onReset } = renderStep(read(NEXT_LABEL))
    expect(screen.getByRole('alert')).toHaveTextContent(NEXT_LABEL.errorMessage)
    for (const name of ['Edit', 'Reset', 'Confirm', /retake/i]) noButton(name)
    fireEvent.click(button('Next label'))
    expect(onReset).toHaveBeenCalledOnce()
  })

  it('after a 404: the message, and one Retake only', () => {
    const { onReset } = renderStep(editing(DRAFT, RETAKE))
    expect(screen.getByRole('alert')).toHaveTextContent(RETAKE.errorMessage)
    for (const name of ['Edit', 'Reset', 'Confirm', 'Next label']) noButton(name)
    expect(screen.getAllByRole('button', { name: /retake/i })).toHaveLength(1)
    fireEvent.click(button(/retake/i))
    expect(onReset).toHaveBeenCalledOnce()
  })

  it.each([NEXT_LABEL, RETAKE])(
    'from editing, after a refusal with one way out ($then), shows the draft read-only: nothing more can be sent',
    (error) => {
      renderStep(editing(DRAFT, error))
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(screen.getByText(DRAFT)).toBeInTheDocument()
      expect(screen.queryByText(/Type it exactly as printed/)).not.toBeInTheDocument()
    },
  )

  it('from editing, after a refusal that stays, the input stays editable', () => {
    renderStep(editing(DRAFT, STAY))
    expect(input()).toHaveValue(DRAFT)
  })

  it('with no error, shows no alert', () => {
    renderStep(read())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
