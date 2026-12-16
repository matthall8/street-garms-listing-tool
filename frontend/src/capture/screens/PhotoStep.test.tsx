import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PhotoStep } from './PhotoStep'
import type { CaptureState } from '../state'

type StepState = Extract<CaptureState, { status: 'idle' | 'uploading' }>

const PHOTO = new File(['not a real photo'], 'label.jpg', { type: 'image/jpeg' })
const UPRIGHT = 'Keep the photo upright, with the label filling the frame.'

const STATES: StepState[] = [
  { status: 'idle' },
  { status: 'uploading', photo: PHOTO, slow: false },
  { status: 'uploading', photo: PHOTO, slow: true },
]

const renderStep = (state: StepState) => {
  const callbacks = { onPhotoAttached: vi.fn() }
  render(<PhotoStep state={state} {...callbacks} />)
  return callbacks
}

const cameraInput = () => screen.getByLabelText(/open camera/i)
const choose = (files: File[]) => fireEvent.change(cameraInput(), { target: { files } })
const photo = () => screen.getByRole('img', { name: 'Attached photo of the label' })

describe.each(STATES)('every state ($status)', (state) => {
  it('shows the heading and both guidance lines, upright included', () => {
    renderStep(state)
    expect(screen.getByRole('heading', { level: 2, name: 'Photograph the label' })).toBeInTheDocument()
    expect(screen.getByText(/Find the small tag with/)).toBeInTheDocument()
    expect(screen.getByText(UPRIGHT)).toBeInTheDocument()
  })

  it('offers no Rotate', () => {
    renderStep(state)
    expect(screen.queryByRole('button', { name: /rotate/i })).not.toBeInTheDocument()
  })
})

describe('idle', () => {
  it('shows the camera input for images, and no photo or Read label', () => {
    renderStep({ status: 'idle' })
    expect(cameraInput()).toHaveAttribute('type', 'file')
    expect(cameraInput()).toHaveAttribute('accept', 'image/*')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Read label' })).not.toBeInTheDocument()
  })

  it('a chosen photo is passed up as the same File', () => {
    const { onPhotoAttached } = renderStep({ status: 'idle' })
    choose([PHOTO])
    expect(onPhotoAttached).toHaveBeenCalledExactlyOnceWith(PHOTO)
    expect(onPhotoAttached.mock.calls[0][0]).toBe(PHOTO)
  })

  it('an empty File, or none, passes nothing up', () => {
    const { onPhotoAttached } = renderStep({ status: 'idle' })
    choose([new File([], 'not-a-real-photo-empty', { type: 'image/jpeg' })])
    choose([])
    expect(onPhotoAttached).not.toHaveBeenCalled()
  })
})

describe('uploading', () => {
  it('shows the photo and the reading line as a status', () => {
    renderStep({ status: 'uploading', photo: PHOTO, slow: false })
    expect(photo()).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Reading the ART number…')
  })

  it('once slow, the status line says so', () => {
    renderStep({ status: 'uploading', photo: PHOTO, slow: true })
    expect(screen.getByRole('status')).toHaveTextContent("Still reading, this one's taking longer")
    expect(screen.getByRole('status')).not.toHaveTextContent('Reading the ART number…')
  })

  it('the Reading… button is disabled and calls nothing', () => {
    const callbacks = renderStep({ status: 'uploading', photo: PHOTO, slow: false })
    const button = screen.getByRole('button', { name: 'Reading…' })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(callbacks.onPhotoAttached).not.toHaveBeenCalled()
  })

  it('offers no way out: no Retake, no camera', () => {
    renderStep({ status: 'uploading', photo: PHOTO, slow: false })
    expect(screen.queryByRole('button', { name: 'Retake' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/open camera/i)).not.toBeInTheDocument()
  })
})
