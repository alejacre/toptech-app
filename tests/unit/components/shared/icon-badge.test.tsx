import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Star, Check, AlertCircle, Info, Zap } from 'lucide-react';
import { IconBadge } from '@/components/shared/icon-badge';

describe('IconBadge', () => {
  describe('icon rendering', () => {
    it('should render the provided icon', () => {
      const { container } = render(<IconBadge icon={Star} colorKey="warning" />);
      const svg = container.querySelector('svg');
      expect(svg).toBeInTheDocument();
    });

    it('should render different icons', () => {
      const { container: container1 } = render(<IconBadge icon={Check} colorKey="success" />);
      const { container: container2 } = render(<IconBadge icon={AlertCircle} colorKey="danger" />);
      const { container: container3 } = render(<IconBadge icon={Info} colorKey="accent" />);

      expect(container1.querySelector('svg')).toBeInTheDocument();
      expect(container2.querySelector('svg')).toBeInTheDocument();
      expect(container3.querySelector('svg')).toBeInTheDocument();
    });
  });

  // Fixed square boxes (not padding) so every tile of a role lines up, whatever the glyph.
  describe('size variants', () => {
    it('should use the md 40px tile by default', () => {
      const { container } = render(<IconBadge icon={Star} colorKey="warning" />);
      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      expect(wrapper).toHaveClass('size-10', 'rounded-lg', 'flex', 'items-center', 'justify-center', 'shrink-0');
      expect(icon).toHaveClass('size-5');
    });

    it.each([
      ['sm', 'size-8', 'size-4'],
      ['md', 'size-10', 'size-5'],
      ['lg', 'size-12', 'size-6'],
    ] as const)('should render the %s tile as a %s box with a %s glyph', (size, box, glyph) => {
      const { container } = render(<IconBadge icon={Star} colorKey="warning" size={size} />);
      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      expect(wrapper).toHaveClass(box, 'rounded-lg');
      expect(icon).toHaveClass(glyph);
    });
  });

  describe('accessibility', () => {
    it('hides the glyph from screen readers: the text beside the tile carries the meaning', () => {
      const { container } = render(<IconBadge icon={Star} colorKey="accent" />);
      expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    });
  });

  describe('color variants', () => {
    it('should apply warning color classes', () => {
      const { container } = render(<IconBadge icon={Star} colorKey="warning" />);
      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      expect(wrapper).toHaveClass('bg-warning/10');
      expect(wrapper).toHaveClass('border-warning/30');
      expect(icon).toHaveClass('text-warning');
    });

    it('should apply success color classes', () => {
      const { container } = render(<IconBadge icon={Check} colorKey="success" />);
      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      expect(wrapper).toHaveClass('bg-success/10');
      expect(wrapper).toHaveClass('border-success/30');
      expect(icon).toHaveClass('text-success');
    });

    it('should map the legacy blue slot to the accent', () => {
      const { container } = render(<IconBadge icon={Info} colorKey="accent" />);
      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      expect(wrapper).toHaveClass('bg-accent/10');
      expect(wrapper).toHaveClass('border-accent/30');
      expect(icon).toHaveClass('text-accent-link');
    });

    it('should apply danger color classes', () => {
      const { container } = render(<IconBadge icon={AlertCircle} colorKey="danger" />);
      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      expect(wrapper).toHaveClass('bg-destructive/10');
      expect(wrapper).toHaveClass('border-destructive/30');
      expect(icon).toHaveClass('text-destructive');
    });

    it('should map the legacy purple slot to the accent', () => {
      const { container } = render(<IconBadge icon={Zap} colorKey="accent" />);
      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      expect(wrapper).toHaveClass('bg-accent/10');
      expect(wrapper).toHaveClass('border-accent/30');
      expect(icon).toHaveClass('text-accent-link');
    });

    it('should map the legacy yellow slot to warning', () => {
      const { container } = render(<IconBadge icon={Star} colorKey="warning" />);
      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      expect(wrapper).toHaveClass('bg-warning/10');
      expect(wrapper).toHaveClass('border-warning/30');
      expect(icon).toHaveClass('text-warning');
    });

    it('should apply accent color classes', () => {
      const { container } = render(<IconBadge icon={Star} colorKey="accent" />);
      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      expect(wrapper).toHaveClass('bg-accent/10');
      expect(wrapper).toHaveClass('border-accent/30');
      expect(icon).toHaveClass('text-accent-link');
    });
  });

  describe('border styling', () => {
    it('should always have border class', () => {
      const { container } = render(<IconBadge icon={Star} colorKey="warning" />);
      const wrapper = container.firstChild;
      expect(wrapper).toHaveClass('border');
    });
  });

  describe('custom className', () => {
    it('should apply custom className to wrapper', () => {
      const { container } = render(<IconBadge icon={Star} colorKey="warning" className="my-custom-class" />);
      const wrapper = container.firstChild;
      expect(wrapper).toHaveClass('my-custom-class');
    });

    it('should maintain default classes with custom className', () => {
      const { container } = render(<IconBadge icon={Star} colorKey="success" className="mt-4" />);
      const wrapper = container.firstChild;
      expect(wrapper).toHaveClass('border');
      expect(wrapper).toHaveClass('bg-success/10');
      expect(wrapper).toHaveClass('mt-4');
    });
  });

  describe('combined props', () => {
    it('should handle all props together', () => {
      const { container } = render(<IconBadge icon={Check} colorKey="success" size="lg" className="shadow-md" />);

      const wrapper = container.firstChild;
      const icon = container.querySelector('svg');

      // Size
      expect(wrapper).toHaveClass('size-12');
      expect(icon).toHaveClass('size-6');

      // Color
      expect(wrapper).toHaveClass('bg-success/10');
      expect(icon).toHaveClass('text-success');

      // Custom class
      expect(wrapper).toHaveClass('shadow-md');
    });
  });
});
