import { DEFAULT_MAX_UPLOAD_SIZE_BYTES, DEFAULT_MAX_UPLOAD_SIZE_MB } from '@docutrace/shared';
import clsx from 'clsx';
import { FileUp, Loader2 } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Alert, Button } from '../../components/ui';
import { ApiError } from '../../services/apiClient';
import { documentsApi } from '../../services/documentsApi';
import { formatFileSize } from './formatters';

interface DocumentUploadPanelProps {
  onUploaded: (filename: string) => void;
}

export function DocumentUploadPanel({ onUploaded }: DocumentUploadPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [activeFileName, setActiveFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function processFile(file: File | undefined): Promise<void> {
    if (!file || isUploading) return;
    setError(null);

    if (file.size === 0) {
      setError('The selected file is empty. Choose a valid PDF document.');
      return;
    }

    if (file.size > DEFAULT_MAX_UPLOAD_SIZE_BYTES) {
      setError(
        `This file is ${formatFileSize(file.size)}, which exceeds the ${DEFAULT_MAX_UPLOAD_SIZE_MB} MB upload limit.`,
      );
      return;
    }

    const lowerName = file.name.toLowerCase();
    const looksLikePdf =
      file.type === 'application/pdf' || (!file.type && lowerName.endsWith('.pdf'));
    if (!looksLikePdf) {
      setError('Only PDF documents (.pdf) are supported.');
      return;
    }

    setIsUploading(true);
    setProgress(0);
    setActiveFileName(file.name);

    try {
      const result = await documentsApi.upload(file, (percent) => {
        setProgress(percent);
      });
      setProgress(100);
      onUploaded(result.document.filename);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to upload the document right now. Please try again.');
      }
    } finally {
      setIsUploading(false);
      setActiveFileName(null);
      setProgress(0);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    void processFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    void processFile(file);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    event.stopPropagation();
    if (!isUploading && !dragActive) {
      setDragActive(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={handleFileChange}
        className="sr-only"
        aria-label="Choose a PDF file to upload"
        disabled={isUploading}
      />

      <div
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        className={clsx(
          'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-5 sm:p-6',
          'rounded-[var(--dt-radius-lg)] border border-dashed transition-colors duration-[var(--dt-transition-fast)]',
          dragActive
            ? 'bg-[var(--dt-accent-soft)] border-[var(--dt-accent)]'
            : 'bg-[var(--dt-surface)] border-[var(--dt-border-strong)]',
        )}
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--dt-radius-sm)] bg-[var(--dt-surface-subtle)] border border-[var(--dt-border)] text-[var(--dt-accent)]">
            {isUploading ? (
              <Loader2 className="h-5 w-5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <FileUp className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-[14.5px] font-medium text-[var(--dt-text-primary)]">
              {isUploading
                ? `Uploading ${activeFileName ?? 'PDF'}…`
                : dragActive
                  ? 'Drop your PDF to upload'
                  : 'Upload a PDF document'}
            </p>
            <p className="mt-0.5 text-[13px] text-[var(--dt-text-secondary)]">
              {isUploading
                ? `Transferring file securely (${progress}%).`
                : `Drag and drop a PDF here, or choose a file. Up to ${DEFAULT_MAX_UPLOAD_SIZE_MB} MB per document.`}
            </p>
          </div>
        </div>

        <Button
          variant="primary"
          isLoading={isUploading}
          loadingText={`${progress}%`}
          onClick={() => inputRef.current?.click()}
          className="shrink-0 w-full sm:w-auto"
        >
          Choose PDF
        </Button>
      </div>

      {isUploading && (
        <div
          role="progressbar"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Upload progress"
          className="h-1.5 w-full rounded-full bg-[var(--dt-surface-subtle)] overflow-hidden"
        >
          <div
            className="h-full bg-[var(--dt-accent)] transition-[width] duration-150"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      {error && <Alert variant="error">{error}</Alert>}
    </div>
  );
}

