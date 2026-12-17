import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FileUploadZone } from '../FileUploadZone';
import {
  insuranceClaimSchema as componentSchema,
  CLAIM_REASONS as componentReasons,
} from '../types';
import { insuranceClaimSchema, CLAIM_REASONS } from '@/lib/validators';

// #1592 — Insurance claim form refactor: upload validation is isolated in
// FileUploadZone and reports accessible errors; the schema has one source.

// `@/lib/i18n` currently fails to resolve its `./messages` import in this
// checkout, so the translator is replaced with a deterministic lookup table.
vi.mock('@/lib/i18n', () => ({
  useI18n: () => ({ t: (key: string) => (key === 'insurance.upload_document' ? 'Upload document' : key) }),
}));

const MB = 1024 * 1024;

function makeFile(name: string, type: string, size: number) {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

function selectFile(input: HTMLInputElement, file: File) {
  fireEvent.change(input, { target: { files: [file] } });
}

function getInput(container: HTMLElement) {
  return container.querySelector('input[type="file"]') as HTMLInputElement;
}

const defaultProps = {
  selectedFile: null,
  filePreview: null,
  onFileSelect: vi.fn(),
  onError: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('FileUploadZone upload validation (#1592)', () => {
  it('accepts a file at or under 5MB and forwards it to onFileSelect', () => {
    const onFileSelect = vi.fn();
    const onError = vi.fn();
    const { container } = render(
      <FileUploadZone {...defaultProps} onFileSelect={onFileSelect} onError={onError} />,
    );
    const file = makeFile('receipt.pdf', 'application/pdf', 5 * MB);
    selectFile(getInput(container), file);
    expect(onFileSelect).toHaveBeenCalledWith(file);
    expect(onError).not.toHaveBeenCalled();
  });

  it('rejects a file larger than 5MB with an error and does not select it', () => {
    const onFileSelect = vi.fn();
    const onError = vi.fn();
    const { container } = render(
      <FileUploadZone {...defaultProps} onFileSelect={onFileSelect} onError={onError} />,
    );
    selectFile(getInput(container), makeFile('big.png', 'image/png', 5 * MB + 1));
    expect(onError).toHaveBeenCalledWith('File size must be less than 5MB');
    expect(onFileSelect).not.toHaveBeenCalled();
  });

  it('does nothing when the picker is closed without a file', () => {
    const onFileSelect = vi.fn();
    const onError = vi.fn();
    const { container } = render(
      <FileUploadZone {...defaultProps} onFileSelect={onFileSelect} onError={onError} />,
    );
    fireEvent.change(getInput(container), { target: { files: [] } });
    expect(onFileSelect).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('exposes the upload area as an accessible keyboard-operable button', () => {
    render(<FileUploadZone {...defaultProps} />);
    const zone = screen.getByRole('button', { name: 'Upload document' });
    expect(zone).toHaveAttribute('tabindex', '0');
    expect(zone).toHaveAttribute('aria-describedby', 'insurance-file-upload-hint');
  });

  it('opens the file picker on Enter and Space', () => {
    const { container } = render(<FileUploadZone {...defaultProps} />);
    const clickSpy = vi.spyOn(getInput(container), 'click');
    const zone = screen.getByRole('button', { name: 'Upload document' });
    fireEvent.keyDown(zone, { key: 'Enter' });
    expect(clickSpy).toHaveBeenCalled();
    const afterEnter = clickSpy.mock.calls.length;
    fireEvent.keyDown(zone, { key: ' ' });
    expect(clickSpy.mock.calls.length).toBeGreaterThan(afterEnter);
  });

  it('ignores other keys on the upload area', () => {
    const { container } = render(<FileUploadZone {...defaultProps} />);
    const clickSpy = vi.spyOn(getInput(container), 'click');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Upload document' }), { key: 'a' });
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it('shows the format and size hint when no file is selected', () => {
    render(<FileUploadZone {...defaultProps} />);
    expect(screen.getByText('Click to upload JPG, PNG or PDF (max 5MB)')).toBeInTheDocument();
  });

  it('shows the selected file name and a PDF placeholder for PDFs', () => {
    const file = makeFile('policy.pdf', 'application/pdf', 1000);
    render(<FileUploadZone {...defaultProps} selectedFile={file} filePreview="blob:pdf" />);
    expect(screen.getByText('policy.pdf')).toBeInTheDocument();
    expect(screen.getByText('PDF')).toBeInTheDocument();
    expect(screen.queryByAltText('Preview')).not.toBeInTheDocument();
  });

  it('shows an image preview with alt text for image files', () => {
    const file = makeFile('photo.png', 'image/png', 1000);
    render(
      <FileUploadZone
        {...defaultProps}
        selectedFile={file}
        filePreview="data:image/png;base64,AAAA"
      />,
    );
    expect(screen.getByAltText('Preview')).toBeInTheDocument();
    expect(screen.getByText('photo.png')).toBeInTheDocument();
  });
});

describe('insurance claim shared schema (#1592)', () => {
  it('re-exports the canonical schema and reasons from the validators module', () => {
    expect(componentSchema).toBe(insuranceClaimSchema);
    expect(componentReasons).toBe(CLAIM_REASONS);
  });

  it('accepts a claim that uses a listed reason', () => {
    const result = insuranceClaimSchema.safeParse({
      transactionId: 'tx-1',
      insuranceId: 'ins-1',
      reason: CLAIM_REASONS[0],
      description: 'Funds never arrived in my wallet after the payout.',
    });
    expect(result.success).toBe(true);
  });
});
