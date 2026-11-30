import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from './Button'

describe('Button', () => {
  it('is the solid main style by default', () => {
    render(<Button type="button">Go</Button>)
    expect(screen.getByRole('button', { name: 'Go' })).toHaveClass('bg-brand-green')
  })

  it('the secondary variant is outlined, not solid', () => {
    render(<Button type="button" variant="secondary">Back</Button>)
    const button = screen.getByRole('button', { name: 'Back' })
    expect(button).toHaveClass('border-2')
    expect(button).not.toHaveClass('bg-brand-green')
  })

  it('busy shows a spinner before the label and disables it', () => {
    render(<Button type="button" busy>Saving…</Button>)
    const button = screen.getByRole('button', { name: 'Saving…' })
    expect(button).toBeDisabled()
    expect(button.querySelector('.animate-spin')).toHaveAttribute('aria-hidden', 'true')
  })

  it('disabled, looks disabled; busy, stays solid', () => {
    render(
      <>
        <Button type="button" disabled>Next label</Button>
        <Button type="button" busy>Posting…</Button>
      </>,
    )
    expect(screen.getByRole('button', { name: 'Next label' })).toHaveClass('disabled:opacity-50')
    expect(screen.getByRole('button', { name: 'Posting…' })).not.toHaveClass('disabled:opacity-50')
  })

  it('not busy, shows no spinner', () => {
    render(<Button type="button">Go</Button>)
    expect(screen.getByRole('button', { name: 'Go' }).querySelector('.animate-spin')).toBeNull()
  })

  it('passes behaviour through: type and disabled', () => {
    render(<Button type="submit" disabled>Send</Button>)
    const button = screen.getByRole('button', { name: 'Send' })
    expect(button).toHaveAttribute('type', 'submit')
    expect(button).toBeDisabled()
  })
})
