import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

afterEach(cleanup)

// jsdom has no object URLs. Each test gets fresh spies: every created URL is
// distinct, so a test can tell which one was revoked.
beforeEach(() => {
  let created = 0
  URL.createObjectURL = vi.fn(() => `blob:test/${++created}`)
  URL.revokeObjectURL = vi.fn()
})
