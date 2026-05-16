import '@testing-library/jest-dom';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import MarkdownEditor from './MarkdownEditor';

vi.mock('./BlockEditor/BlockEditor', () => ({
  default: ({ value }: { value: string }) => <div data-testid="block-editor">{value}</div>,
}));

describe('MarkdownEditor theme binding', () => {
  it('keeps the editor color mode light even when legacy soil theme remains on the document', () => {
    document.documentElement.setAttribute('data-theme', 'soil');

    const { container } = render(
      <MarkdownEditor value="hello" onChange={() => {}} />,
    );

    expect(container.querySelector('.markdown-editor-container')).toHaveAttribute('data-color-mode', 'light');
  });
});
