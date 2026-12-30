import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ScoreCircle } from '@/components/shared/score-circle';

describe('ScoreCircle', () => {
  describe('component rendering', () => {
    it('should render the score value', () => {
      render(<ScoreCircle score={75} animate={false} />);
      expect(screen.getByText('75')).toBeInTheDocument();
    });

    it('should render with large size by default', () => {
      const { container } = render(<ScoreCircle score={50} animate={false} />);
      const circle = container.firstChild as HTMLElement;
      expect(circle.className).toContain('w-24');
    });

    it('should render with small size when specified', () => {
      const { container } = render(<ScoreCircle score={50} size="sm" animate={false} />);
      const circle = container.firstChild as HTMLElement;
      expect(circle.className).toContain('w-12');
    });

    it('should apply success colours for high scores (>= 70)', () => {
      const { container } = render(<ScoreCircle score={85} animate={false} />);
      const scoreText = screen.getByText('85').closest('span[class*="font-bold"]') as HTMLElement;
      expect(scoreText.className).toContain('text-success');

      const innerCircle = container.querySelector('.rounded-full.border') as HTMLElement;
      expect(innerCircle.className).toContain('bg-success/10');
      expect(innerCircle.className).toContain('border-success/30');
    });

    it('should apply warning colours for medium scores (50-69)', () => {
      const { container } = render(<ScoreCircle score={60} animate={false} />);
      const scoreText = screen.getByText('60').closest('span[class*="font-bold"]') as HTMLElement;
      expect(scoreText.className).toContain('text-warning');

      const innerCircle = container.querySelector('.rounded-full.border') as HTMLElement;
      expect(innerCircle.className).toContain('bg-warning/10');
      expect(innerCircle.className).toContain('border-warning/30');
    });

    it('should apply danger colours for low scores (< 50)', () => {
      const { container } = render(<ScoreCircle score={30} animate={false} />);
      const scoreText = screen.getByText('30').closest('span[class*="font-bold"]') as HTMLElement;
      expect(scoreText.className).toContain('text-destructive');

      const innerCircle = container.querySelector('.rounded-full.border') as HTMLElement;
      expect(innerCircle.className).toContain('bg-destructive/10');
      expect(innerCircle.className).toContain('border-destructive/30');
    });

    it('should handle boundary score of 70', () => {
      render(<ScoreCircle score={70} animate={false} />);
      const scoreText = screen.getByText('70').closest('span[class*="font-bold"]') as HTMLElement;
      expect(scoreText.className).toContain('text-success');
    });

    it('should handle boundary score of 50', () => {
      render(<ScoreCircle score={50} animate={false} />);
      const scoreText = screen.getByText('50').closest('span[class*="font-bold"]') as HTMLElement;
      expect(scoreText.className).toContain('text-warning');
    });

    it.each([
      { score: 69, colour: 'text-warning' },
      { score: 49, colour: 'text-destructive' },
    ])('should apply $colour just below a threshold ($score)', ({ score, colour }) => {
      render(<ScoreCircle score={score} animate={false} />);
      const scoreText = screen.getByText(String(score)).closest('span[class*="font-bold"]') as HTMLElement;
      expect(scoreText.className).toContain(colour);
    });

    it('should handle score of 0', () => {
      render(<ScoreCircle score={0} animate={false} />);
      const scoreText = screen.getByText('0').closest('span[class*="font-bold"]') as HTMLElement;
      expect(scoreText.className).toContain('text-destructive');
    });

    it('should handle score of 100', () => {
      render(<ScoreCircle score={100} animate={false} />);
      const scoreText = screen.getByText('100').closest('span[class*="font-bold"]') as HTMLElement;
      expect(scoreText.className).toContain('text-success');
    });

    it('should render SVG ring when showRing is true', () => {
      const { container } = render(<ScoreCircle score={75} showRing animate={false} />);
      expect(container.querySelector('svg')).toBeInTheDocument();
      expect(container.querySelector('circle')).toBeInTheDocument();
    });

    it('should not render SVG ring by default', () => {
      const { container } = render(<ScoreCircle score={75} animate={false} />);
      expect(container.querySelector('svg')).not.toBeInTheDocument();
    });

    it('should render the translated default label for large size', () => {
      render(<ScoreCircle score={50} animate={false} />);
      expect(screen.getByText('outOf100')).toBeInTheDocument();
    });

    it('should render custom label', () => {
      render(<ScoreCircle score={50} label="puntos" animate={false} />);
      expect(screen.getByText('puntos')).toBeInTheDocument();
    });

    it('should not render label for small size', () => {
      render(<ScoreCircle score={50} size="sm" animate={false} />);
      expect(screen.queryByText('outOf100')).not.toBeInTheDocument();
    });

    it('should not render label when label is empty', () => {
      render(<ScoreCircle score={50} label="" animate={false} />);
      expect(screen.queryByText('outOf100')).not.toBeInTheDocument();
    });

    it('should render small ring when showRing + size sm', () => {
      const { container } = render(<ScoreCircle score={50} showRing size="sm" animate={false} />);
      const svg = container.querySelector('svg')!;
      expect(svg).toHaveClass('size-12');
    });
  });
});
