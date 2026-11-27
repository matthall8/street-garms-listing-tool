import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AlertIcon } from './icons'
import { MessageScreen } from './MessageScreen'

type Props = ComponentProps<typeof MessageScreen>

const renderScreen = (overrides: Partial<Props> = {}) => {
  const props: Props = {
    tone: 'error',
    badge: 'Read failed',
    icon: <AlertIcon className="size-10" />,
    heading: "Couldn't read it",
    body: 'Something went wrong.',
    primaryAction: { label: 'Try again', onClick: vi.fn() },
    ...overrides,
  }
  render(<MessageScreen {...props} />)
  return props
}

const buttons = () => screen.getAllByRole('button')

describe('MessageScreen', () => {
  it('shows the badge, the heading as an h2, and the body', () => {
    renderScreen()
    expect(screen.getByText('Read failed')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: "Couldn't read it" })).toBeInTheDocument()
    expect(screen.getByText('Something went wrong.')).toBeInTheDocument()
  })

  it('takes a body of several paragraphs', () => {
    renderScreen({ body: <><p>First line.</p><p>Second line.</p></> })
    expect(screen.getByText('First line.')).toBeInTheDocument()
    expect(screen.getByText('Second line.')).toBeInTheDocument()
  })

  it('shows children under the body', () => {
    renderScreen({ children: <p>An extra card.</p> })
    expect(screen.getByText('An extra card.')).toBeInTheDocument()
  })

  it("hides the icon circle from screen readers: it's decoration", () => {
    renderScreen()
    // The circle around the icon, not only the icon's own svg.
    expect(document.querySelector('svg')?.parentElement).toHaveAttribute('aria-hidden', 'true')
  })

  it('each tone gives the badge its own colours', () => {
    for (const tone of ['error', 'warning', 'success'] as const) {
      renderScreen({ tone, badge: `${tone} badge` })
    }
    const classes = ['error', 'warning', 'success'].map((tone) => screen.getByText(`${tone} badge`).className)
    expect(new Set(classes).size).toBe(3)
  })
})

describe('MessageScreen buttons', () => {
  it('with only a main action, shows one button that calls it', () => {
    const { primaryAction } = renderScreen()
    expect(buttons()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(primaryAction.onClick).toHaveBeenCalledOnce()
  })

  it('with a second action, shows it first, and each calls its own', () => {
    const { primaryAction, secondaryAction } = renderScreen({
      secondaryAction: { label: 'Retake', onClick: vi.fn() },
    })
    expect(buttons().map((b) => b.textContent)).toEqual(['Retake', 'Try again'])
    fireEvent.click(screen.getByRole('button', { name: 'Retake' }))
    expect(secondaryAction?.onClick).toHaveBeenCalledOnce()
    expect(primaryAction.onClick).not.toHaveBeenCalled()
  })

  it('a busy main action is disabled, shows its label with a spinner, and calls nothing', () => {
    const { primaryAction } = renderScreen({
      primaryAction: { label: 'Posting…', onClick: vi.fn(), busy: true },
    })
    const button = screen.getByRole('button', { name: 'Posting…' })
    expect(button).toBeDisabled()
    expect(button.querySelector('.animate-spin')).not.toBeNull()
    fireEvent.click(button)
    expect(primaryAction.onClick).not.toHaveBeenCalled()
  })

  it('a main action that is not busy shows no spinner', () => {
    renderScreen()
    expect(screen.getByRole('button', { name: 'Try again' }).querySelector('.animate-spin')).toBeNull()
  })

  it('a disabled second action calls nothing', () => {
    const { secondaryAction } = renderScreen({
      secondaryAction: { label: 'Next label', onClick: vi.fn(), disabled: true },
    })
    const button = screen.getByRole('button', { name: 'Next label' })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(secondaryAction?.onClick).not.toHaveBeenCalled()
  })
})
