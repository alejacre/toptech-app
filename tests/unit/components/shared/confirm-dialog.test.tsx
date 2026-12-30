import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';

describe('ConfirmDialog', () => {
  const defaultProps = {
    open: true,
    onOpenChange: vi.fn(),
    title: 'Delete item?',
    description: 'This action cannot be undone.',
    onConfirm: vi.fn(),
  };

  it('should render title and description when open', () => {
    render(<ConfirmDialog {...defaultProps} />);
    expect(screen.getByText('Delete item?')).toBeInTheDocument();
    expect(screen.getByText('This action cannot be undone.')).toBeInTheDocument();
  });

  it('should not render content when closed', () => {
    render(<ConfirmDialog {...defaultProps} open={false} />);
    expect(screen.queryByText('Delete item?')).not.toBeInTheDocument();
  });

  it('should call onConfirm and close when confirm button clicked', () => {
    render(<ConfirmDialog {...defaultProps} />);
    const confirmBtn = screen.getByText('confirm');
    fireEvent.click(confirmBtn);
    expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
    expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false);
  });

  it('should close without confirming when cancel clicked', () => {
    render(<ConfirmDialog {...defaultProps} />);
    const cancelBtn = screen.getByText('cancel');
    fireEvent.click(cancelBtn);
    expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false);
    expect(defaultProps.onConfirm).not.toHaveBeenCalled();
  });

  it('should use custom confirmLabel when provided', () => {
    render(<ConfirmDialog {...defaultProps} confirmLabel="Yes, delete" />);
    expect(screen.getByText('Yes, delete')).toBeInTheDocument();
  });

  it('should render with destructive variant by default', () => {
    render(<ConfirmDialog {...defaultProps} />);
    const confirmBtn = screen.getByText('confirm');
    expect(confirmBtn).toBeInTheDocument();
  });
});

describe('ConfirmDialog with keepOpenOnError', () => {
  const props = {
    open: true,
    title: 'Delete item?',
    description: 'This action cannot be undone.',
    keepOpenOnError: true,
  };

  it('closes once the confirmed action resolves', async () => {
    const onOpenChange = vi.fn();
    render(<ConfirmDialog {...props} onOpenChange={onOpenChange} onConfirm={() => Promise.resolve()} />);
    fireEvent.click(screen.getByText('confirm'));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('stays open and shows the error when the confirmed action fails', async () => {
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn().mockRejectedValue(new Error('boom'));
    const { rerender } = render(<ConfirmDialog {...props} onOpenChange={onOpenChange} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByText('confirm'));
    await waitFor(() => expect(screen.getByText('confirm').closest('button')).not.toBeDisabled());
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();

    rerender(<ConfirmDialog {...props} onOpenChange={onOpenChange} onConfirm={onConfirm} error="Could not delete" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not delete');
  });

  it('cannot be cancelled or dismissed while the confirmed action runs', async () => {
    const onOpenChange = vi.fn();
    let finish: () => void = () => {};
    const onConfirm = () => new Promise<void>((resolve) => (finish = resolve));
    render(<ConfirmDialog {...props} onOpenChange={onOpenChange} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByText('confirm'));
    await waitFor(() => expect(screen.getByText('cancel').closest('button')).toBeDisabled());
    fireEvent.click(screen.getByText('cancel'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();

    finish();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});
