/* eslint-disable @next/next/no-html-link-for-pages */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '../../utils/render';
import userEvent from '@testing-library/user-event';
import { Button } from '@/components/ui/button';

/**
 * Behavioral tests for <Button>. We do NOT test CSS class strings anymore —
 * those were a brittle snapshot of Tailwind utilities that broke every time
 * we renamed a token (`bg-primary` → `bg-brand`) without the rendering
 * actually regressing. If styling visually breaks, e2e / visual tests catch it.
 *
 * Here we test behavior the user can observe:
 *   - The button is accessible (role, aria-label)
 *   - asChild correctly forwards the composed element
 *   - Disabled actually prevents clicks
 *   - Props pass through to the underlying element
 */
describe('Button — behavior', () => {
  describe('accessibility', () => {
    it('renders as a button by default', () => {
      render(<Button>Click me</Button>);
      expect(screen.getByRole('button', { name: 'Click me' })).toBeInTheDocument();
    });

    it('forwards aria-label', () => {
      render(<Button aria-label="Close dialog">X</Button>);
      expect(screen.getByRole('button', { name: 'Close dialog' })).toBeInTheDocument();
    });
  });

  describe('click handling', () => {
    it('calls onClick when clicked', async () => {
      const user = userEvent.setup();
      const handleClick = vi.fn();
      render(<Button onClick={handleClick}>Click me</Button>);

      await user.click(screen.getByRole('button'));
      expect(handleClick).toHaveBeenCalledTimes(1);
    });

    it('does not call onClick when disabled', async () => {
      const user = userEvent.setup();
      const handleClick = vi.fn();
      render(
        <Button disabled onClick={handleClick}>
          Disabled
        </Button>,
      );

      await user.click(screen.getByRole('button'));
      expect(handleClick).not.toHaveBeenCalled();
    });

    it('marks the element as disabled so assistive tech knows', () => {
      render(<Button disabled>Disabled</Button>);
      expect(screen.getByRole('button')).toBeDisabled();
    });
  });

  describe('asChild composition', () => {
    it('renders the child element instead of a <button> when asChild is true', () => {
      render(
        <Button asChild>
          <a href="/test">Link Button</a>
        </Button>,
      );
      const link = screen.getByRole('link');
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute('href', '/test');
    });
  });

  describe('prop forwarding', () => {
    it('forwards type attribute (so the button can submit a form)', () => {
      render(<Button type="submit">Submit</Button>);
      expect(screen.getByRole('button')).toHaveAttribute('type', 'submit');
    });

    it('forwards data attributes', () => {
      render(<Button data-testid="test-btn">Button</Button>);
      expect(screen.getByTestId('test-btn')).toBeInTheDocument();
    });

    it('merges a custom className with the internal classes', () => {
      render(<Button className="custom-class">Button</Button>);
      // Only assert our custom class is preserved — we don't care about
      // the internal Tailwind soup.
      expect(screen.getByRole('button')).toHaveClass('custom-class');
    });
  });
});
