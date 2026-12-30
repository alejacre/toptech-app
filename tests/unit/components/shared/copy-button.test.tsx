import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { CopyButton } from '@/components/shared/copy-button';

describe('CopyButton', () => {
  const mockClipboard = {
    writeText: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: mockClipboard,
    });
    mockClipboard.writeText.mockResolvedValue(undefined);
  });

  it('should render copy button', () => {
    render(<CopyButton text="test text" />);
    const button = screen.getByRole('button');
    expect(button).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-label', 'copy');
  });

  it('should copy text to clipboard when clicked', async () => {
    const textToCopy = 'Hello, World!';
    render(<CopyButton text={textToCopy} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });

    expect(mockClipboard.writeText).toHaveBeenCalledWith(textToCopy);
  });

  it('should handle empty string', async () => {
    render(<CopyButton text="" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });

    expect(mockClipboard.writeText).toHaveBeenCalledWith('');
  });

  it('should handle special characters in text', async () => {
    const specialText = '<script>alert("xss")</script>';
    render(<CopyButton text={specialText} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });

    expect(mockClipboard.writeText).toHaveBeenCalledWith(specialText);
  });

  it('should handle multiline text', async () => {
    const multilineText = 'Line 1\nLine 2\nLine 3';
    render(<CopyButton text={multilineText} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });

    expect(mockClipboard.writeText).toHaveBeenCalledWith(multilineText);
  });

  it('should render an svg icon inside the button', () => {
    render(<CopyButton text="test" />);
    expect(screen.getByRole('button').querySelector('svg')).toBeInTheDocument();
  });

  it('should handle unicode text', async () => {
    const unicodeText = 'Hello 世界 مرحبا 🎉';
    render(<CopyButton text={unicodeText} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });

    expect(mockClipboard.writeText).toHaveBeenCalledWith(unicodeText);
  });

  it('should handle very long text', async () => {
    const longText = 'a'.repeat(10000);
    render(<CopyButton text={longText} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });

    expect(mockClipboard.writeText).toHaveBeenCalledWith(longText);
  });

  it('should silently fail when clipboard API throws', async () => {
    mockClipboard.writeText.mockRejectedValue(new Error('Not allowed'));
    render(<CopyButton text="test" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });

    // Should not throw, button still renders
    expect(screen.getByRole('button')).toBeInTheDocument();
  });
});
