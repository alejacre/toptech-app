import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '../../utils/render';
import userEvent from '@testing-library/user-event';
import { FileUploadZone, matchesAccept } from '@/components/shared/file-upload-zone';

describe('FileUploadZone', () => {
  const defaultProps = {
    onFileSelect: vi.fn(),
    onFileClear: vi.fn(),
    file: null,
    accept: '.pdf,.docx',
    label: 'Subir CV',
    hint: 'PDF o DOCX, máximo 5MB',
    inputId: 'test-upload',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('when no file is selected', () => {
    it('should render upload button with label', () => {
      render(<FileUploadZone {...defaultProps} />);

      expect(screen.getByText('Subir CV')).toBeInTheDocument();
    });

    it('should render hint text', () => {
      render(<FileUploadZone {...defaultProps} />);

      expect(screen.getByText(/PDF o DOCX/)).toBeInTheDocument();
    });

    it('should have hidden file input', () => {
      render(<FileUploadZone {...defaultProps} />);

      const input = document.getElementById('test-upload') as HTMLInputElement;
      expect(input).toBeInTheDocument();
      expect(input).toHaveClass('hidden');
      expect(input).toHaveAttribute('accept', '.pdf,.docx');
    });

    it('should not render clear button', () => {
      render(<FileUploadZone {...defaultProps} />);

      expect(screen.queryByRole('button', { name: /clear|remove|x/i })).not.toBeInTheDocument();
    });
  });

  describe('when file is selected', () => {
    const mockFile = new File(['content'], 'resume.pdf', { type: 'application/pdf' });

    it('should show file name', () => {
      render(<FileUploadZone {...defaultProps} file={mockFile} />);

      expect(screen.getByText('resume.pdf')).toBeInTheDocument();
    });

    it('should show file size', () => {
      render(<FileUploadZone {...defaultProps} file={mockFile} />);

      // File content is 'content' = 7 bytes
      expect(screen.getByText('7 B')).toBeInTheDocument();
    });

    it('should hide upload button', () => {
      render(<FileUploadZone {...defaultProps} file={mockFile} />);

      expect(screen.queryByText('Subir CV')).not.toBeInTheDocument();
    });

    it('should hide hint text', () => {
      render(<FileUploadZone {...defaultProps} file={mockFile} />);

      expect(screen.queryByText(/PDF o DOCX/)).not.toBeInTheDocument();
    });
  });

  describe('file selection via input', () => {
    it('should call onFileSelect when file is selected', async () => {
      const user = userEvent.setup();
      const onFileSelect = vi.fn();

      render(<FileUploadZone {...defaultProps} onFileSelect={onFileSelect} />);

      const input = document.getElementById('test-upload') as HTMLInputElement;
      const file = new File(['test'], 'test.pdf', { type: 'application/pdf' });

      await user.upload(input, file);

      expect(onFileSelect).toHaveBeenCalledWith(file);
    });

    it('should not call onFileSelect when no file selected', async () => {
      const onFileSelect = vi.fn();

      render(<FileUploadZone {...defaultProps} onFileSelect={onFileSelect} />);

      const input = document.getElementById('test-upload') as HTMLInputElement;
      fireEvent.change(input, { target: { files: null } });

      expect(onFileSelect).not.toHaveBeenCalled();
    });
  });

  describe('reselecting and dropping', () => {
    it('clears the input after a selection so the same file can be picked again', async () => {
      const user = userEvent.setup();
      const onFileSelect = vi.fn();
      render(<FileUploadZone {...defaultProps} onFileSelect={onFileSelect} />);

      const input = document.getElementById('test-upload') as HTMLInputElement;
      const file = new File(['test'], 'test.pdf', { type: 'application/pdf' });
      await user.upload(input, file);

      expect(onFileSelect).toHaveBeenCalledWith(file);
      expect(input.value).toBe('');
    });

    it('accepts a dropped file that matches accept', () => {
      const onFileSelect = vi.fn();
      render(<FileUploadZone {...defaultProps} onFileSelect={onFileSelect} />);
      const zone = document.getElementById('test-upload')!.parentElement!;
      const file = new File(['test'], 'CV.DOCX', { type: '' });

      fireEvent.drop(zone, { dataTransfer: { files: [file] } });

      expect(onFileSelect).toHaveBeenCalledWith(file);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('rejects a dropped file that does not match accept and says why', () => {
      const onFileSelect = vi.fn();
      render(<FileUploadZone {...defaultProps} onFileSelect={onFileSelect} />);
      const zone = document.getElementById('test-upload')!.parentElement!;
      const file = new File(['x'], 'photo.png', { type: 'image/png' });

      fireEvent.drop(zone, { dataTransfer: { files: [file] } });

      expect(onFileSelect).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent('invalidType');
    });

    it('clears the rejection message once a valid file is picked or dropped', async () => {
      const user = userEvent.setup();
      render(<FileUploadZone {...defaultProps} />);
      const input = document.getElementById('test-upload') as HTMLInputElement;
      const zone = input.parentElement!;

      fireEvent.drop(zone, { dataTransfer: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] } });
      expect(screen.getByRole('alert')).toBeInTheDocument();
      await user.upload(input, new File(['x'], 'cv.pdf', { type: 'application/pdf' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      fireEvent.drop(zone, { dataTransfer: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] } });
      fireEvent.drop(zone, { dataTransfer: { files: [new File(['x'], 'cv.docx', { type: '' })] } });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('clears the rejection message when the selected file is removed', async () => {
      const user = userEvent.setup();
      const file = new File(['x'], 'cv.pdf', { type: 'application/pdf' });
      const { rerender } = render(<FileUploadZone {...defaultProps} />);
      fireEvent.drop(document.getElementById('test-upload')!.parentElement!, {
        dataTransfer: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] },
      });
      expect(screen.getByRole('alert')).toBeInTheDocument();

      // A file is chosen elsewhere (e.g. restored from state), then removed.
      rerender(<FileUploadZone {...defaultProps} file={file} />);
      await user.click(screen.getByRole('button', { name: 'removeFile' }));
      rerender(<FileUploadZone {...defaultProps} file={null} />);

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it.each([
      ['image/*', new File([''], 'a.webp', { type: 'image/webp' }), true],
      ['image/jpeg,image/png', new File([''], 'a.gif', { type: 'image/gif' }), false],
      ['*', new File([''], 'anything.bin', { type: '' }), true],
    ])('matchesAccept(%s) for %s is %s', (accept, file, expected) => {
      expect(matchesAccept(file, accept)).toBe(expected);
    });
  });

  describe('clear functionality', () => {
    it('should call onFileClear when clear button is clicked', async () => {
      const user = userEvent.setup();
      const onFileClear = vi.fn();
      const mockFile = new File(['content'], 'resume.pdf', { type: 'application/pdf' });

      render(<FileUploadZone {...defaultProps} file={mockFile} onFileClear={onFileClear} />);

      const clearButton = screen.getByRole('button');
      await user.click(clearButton);

      expect(onFileClear).toHaveBeenCalled();
    });
  });

  describe('file size formatting', () => {
    it('should format bytes correctly', () => {
      const smallFile = new File(['x'.repeat(500)], 'small.pdf');
      render(<FileUploadZone {...defaultProps} file={smallFile} />);
      expect(screen.getByText('500 B')).toBeInTheDocument();
    });

    it('should format kilobytes correctly', () => {
      const kbFile = new File(['x'.repeat(1500)], 'medium.pdf');
      render(<FileUploadZone {...defaultProps} file={kbFile} />);
      expect(screen.getByText('1.5 KB')).toBeInTheDocument();
    });

    it('should format megabytes correctly', () => {
      const mbFile = new File(['x'.repeat(1500000)], 'large.pdf');
      render(<FileUploadZone {...defaultProps} file={mbFile} />);
      expect(screen.getByText('1.43 MB')).toBeInTheDocument();
    });
  });
});
