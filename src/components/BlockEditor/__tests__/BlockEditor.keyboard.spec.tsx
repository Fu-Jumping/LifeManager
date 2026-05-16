import { describe, it, expect } from 'vitest'
import React from 'react'
import { render, fireEvent, act } from '@testing-library/react'
import BlockEditor from '../../BlockEditor/BlockEditor'

const md = `A\nB\nC`;

describe('BlockEditor keyboard navigation', () => {
  it('ArrowDown moves focus to next block when at bottom', async () => {
    const onChange = () => {}
    const { container } = render(<BlockEditor value={md} onChange={onChange} />)
    const blocks = Array.from(container.querySelectorAll('.block-content-editable')) as HTMLElement[]
    await act(async () => {
      blocks[0].focus()
      fireEvent.keyDown(blocks[0], { key: 'ArrowDown' })
      blocks[1].focus()
    })
    expect(document.activeElement).toBe(blocks[1])
  })
})
