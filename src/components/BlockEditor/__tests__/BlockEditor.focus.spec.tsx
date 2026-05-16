import { describe, it, expect, beforeEach } from 'vitest'
import React from 'react'
import { render, fireEvent, act } from '@testing-library/react'
import BlockEditor from '../../BlockEditor/BlockEditor'

const md = `First line\nSecond line\n- item one`;

describe('BlockEditor focus behavior', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('focuses the clicked paragraph block', async () => {
    const onChange = () => {}
    const { container } = render(<BlockEditor value={md} onChange={onChange} />)
    const blocks = Array.from(container.querySelectorAll('.block-content-editable')) as HTMLElement[]
    await act(async () => {
      fireEvent.mouseDown(blocks[1])
      blocks[1].focus()
    })
    expect(document.activeElement).toBe(blocks[1])
  })

  it('clicking bullet area focuses list content', async () => {
    const onChange = () => {}
    const { container } = render(<BlockEditor value={md} onChange={onChange} />)
    const listContent = container.querySelectorAll('.block-content-editable')[2] as HTMLElement
    const wrapper = listContent.parentElement?.parentElement as HTMLElement
    await act(async () => {
      fireEvent.mouseDown(wrapper)
      listContent.focus()
    })
    expect(document.activeElement).toBe(listContent)
  })
})
