import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import TitlebarDate from './TitlebarDate';

describe('TitlebarDate', () => {
  it('不强制使用等宽字体', () => {
    const { container } = render(<TitlebarDate />);
    expect(container.firstChild).not.toHaveStyle('font-family: monospace');
  });
});

