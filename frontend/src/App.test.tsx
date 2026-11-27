import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import App from './App.tsx'

it('shows the header and the capture screen', () => {
  render(<App />)

  expect(screen.getByRole('img', { name: 'Street Garms' })).toBeInTheDocument()
  // The page's one h1, on every screen; each screen's title is an h2.
  expect(screen.getByRole('heading', { level: 1, name: 'Label reader' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 2, name: 'Photograph the label' })).toBeInTheDocument()
  expect(screen.getByLabelText(/open camera/i)).toBeInTheDocument()
})
