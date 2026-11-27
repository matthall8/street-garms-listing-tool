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

  it('passes behaviour through: type and disabled', () => {
    render(<Button type="submit" disabled>Send</Button>)
    const button = screen.getByRole('button', { name: 'Send' })
    expect(button).toHaveAttribute('type', 'submit')
    expect(button).toBeDisabled()
  })
})
