import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import QingzhuLogoMotion from './QingzhuLogoMotion';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (filePath: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

describe('QingzhuLogoMotion', () => {
  it('renders three bamboo pillars, foreground leaf, and accessible label by default', () => {
    render(<QingzhuLogoMotion size={56} />);

    const root = screen.getByRole('img', { name: '加载中' });
    expect(root).toHaveClass('lm-qingzhu-logo', 'lm-qingzhu-logo--loading', 'lm-qingzhu-logo--size-md');
    expect(root).toHaveAttribute('data-motion-variant', 'loading');
    expect(root).toHaveAttribute('data-size-tier', 'md');
    expect(root.querySelectorAll('.lm-qingzhu-logo__pillar')).toHaveLength(3);
    expect(root.querySelector('.lm-qingzhu-logo__leaf')).not.toBeNull();
    expect(root.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('hides from assistive tech in decorative mode and supports splash + shadow', () => {
    render(<QingzhuLogoMotion size={96} variant="splash" decorative showShadow elevated />);

    const root = screen.getByTestId('qingzhu-logo-motion');
    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(root).not.toHaveAttribute('role');
    expect(root).toHaveClass(
      'lm-qingzhu-logo--splash',
      'lm-qingzhu-logo--with-shadow',
      'lm-qingzhu-logo--elevated',
    );
    expect(root.querySelector('.lm-qingzhu-logo__shadow')).not.toBeNull();
  });

  it('generates distinct SVG linearGradient IDs when multiple instances mount together', () => {
    const { container } = render(
      <>
        <QingzhuLogoMotion size={32} />
        <QingzhuLogoMotion size={48} />
      </>,
    );

    const gradients = Array.from(container.querySelectorAll('linearGradient')).map((el) => el.id);
    expect(gradients).toHaveLength(2);
    expect(gradients[0]).toBeTruthy();
    expect(gradients[0]).not.toBe(gradients[1]);
  });

  it('defines prefers-reduced-motion fallback and avoids framer-motion dependency', () => {
    const tsx = nodeFs.readFileSync('src/components/motion/QingzhuLogoMotion.tsx', 'utf8');
    const css = nodeFs.readFileSync('src/components/motion/QingzhuLogoMotion.css', 'utf8');

    expect(tsx).not.toContain('framer-motion');
    expect(css).toContain('@keyframes lm-qingzhu-pillar-bounce-1');
    expect(css).toContain('@keyframes lm-qingzhu-pillar-bounce-2');
    expect(css).toContain('@keyframes lm-qingzhu-pillar-bounce-3');
    expect(css).toContain('@keyframes lm-qingzhu-leaf-sway');
    expect(css).toContain('@keyframes lm-qingzhu-splash-grow');
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  it('assigns sm / md / lg size tiers for multi-scale bounce tuning', () => {
    const { rerender } = render(<QingzhuLogoMotion size={28} decorative />);
    expect(screen.getByTestId('qingzhu-logo-motion')).toHaveAttribute('data-size-tier', 'sm');

    rerender(<QingzhuLogoMotion size={48} decorative />);
    expect(screen.getByTestId('qingzhu-logo-motion')).toHaveAttribute('data-size-tier', 'md');

    rerender(<QingzhuLogoMotion size={144} decorative />);
    expect(screen.getByTestId('qingzhu-logo-motion')).toHaveAttribute('data-size-tier', 'lg');
  });
});
