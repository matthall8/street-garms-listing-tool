import { render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Photo } from './Photo'

const ALT = 'The label photo'
const photo = (name = 'label.jpg') => new File(['x'], name, { type: 'image/jpeg' })

const created = () => vi.mocked(URL.createObjectURL).mock.results.map((result) => result.value as string)
const revoked = () => vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url)
const image = () => screen.getByRole('img', { name: ALT })

describe('Photo', () => {
  it('shows the File through an object URL made from that same File, drawn to no canvas', () => {
    const file = photo()
    render(<Photo file={file} alt={ALT} />)
    expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(file)
    expect(image()).toHaveAttribute('src', created()[0])
  })

  it('revokes its URL when it goes away', () => {
    const { unmount } = render(<Photo file={photo()} alt={ALT} />)
    expect(revoked()).toEqual([])
    unmount()
    expect(revoked()).toEqual([created()[0]])
  })

  it('on a new File, revokes the old URL and shows a new one', () => {
    const { rerender } = render(<Photo file={photo('not-a-real-photo-a')} alt={ALT} />)
    const second = photo('not-a-real-photo-b')
    rerender(<Photo file={second} alt={ALT} />)
    const [firstUrl, secondUrl] = created()
    expect(URL.createObjectURL).toHaveBeenLastCalledWith(second)
    expect(revoked()).toEqual([firstUrl])
    expect(image()).toHaveAttribute('src', secondUrl)
  })

  it('under StrictMode, shows a URL that has not been revoked', () => {
    // StrictMode mounts, cleans up and mounts again: the shown URL must be live.
    render(
      <StrictMode>
        <Photo file={photo()} alt={ALT} />
      </StrictMode>,
    )
    const shown = image().getAttribute('src')
    expect(shown).toMatch(/^blob:/)
    expect(revoked()).not.toContain(shown)
  })
})
