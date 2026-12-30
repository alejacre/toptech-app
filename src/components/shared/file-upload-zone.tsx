'use client';

import { useState } from 'react';
import Image from 'next/image';
import { LucideIcon, Upload, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

interface FileUploadZoneProps {
  onFileSelect: (file: File) => void;
  onFileClear: () => void;
  file: File | null;
  accept: string;
  label: string;
  hint?: string;
  icon?: LucideIcon;
  preview?: string;
  inputId: string;
  className?: string;
}

/**
 * Same rule as the input's `accept` attribute (which the picker enforces but a drop does not):
 * `.ext` suffixes, `type/*` families and exact MIME types; `*` or empty accepts anything.
 */
export function matchesAccept(file: File, accept: string): boolean {
  const tokens = accept
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0 || tokens.includes('*') || tokens.includes('*/*')) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return tokens.some((token) => {
    if (token.startsWith('.')) return name.endsWith(token);
    if (token.endsWith('/*')) return type.startsWith(token.slice(0, -1));
    return type === token;
  });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function FileUploadZone({
  onFileSelect,
  onFileClear,
  file,
  accept,
  label,
  hint,
  icon: Icon = Upload,
  preview,
  inputId,
  className,
}: FileUploadZoneProps): React.ReactNode {
  const t = useTranslations('common.fileUpload');
  const tAria = useTranslations('common.aria');
  const [rejected, setRejected] = useState(false);

  function handleDrop(e: React.DragEvent): void {
    e.preventDefault();
    const droppedFile = e.dataTransfer.files[0];
    if (!droppedFile) return;
    const allowed = matchesAccept(droppedFile, accept);
    setRejected(!allowed);
    if (allowed) onFileSelect(droppedFile);
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>): void {
    const selectedFile = e.target.files?.[0];
    // Cleared so picking the same file again (after removing it) fires change again.
    e.target.value = '';
    if (!selectedFile) return;
    setRejected(false);
    onFileSelect(selectedFile);
  }

  return (
    <div onDrop={handleDrop} onDragOver={(e) => e.preventDefault()} className={className}>
      <input
        id={inputId}
        type="file"
        accept={accept}
        onChange={handleChange}
        className="hidden"
        aria-label={t('ariaUpload')}
      />

      {file ? (
        <div className="flex items-center justify-between p-4 border border-accent bg-card rounded-lg">
          <div className="flex items-center gap-3 min-w-0">
            {preview ? (
              <Image
                src={preview}
                alt="Preview"
                width={40}
                height={40}
                unoptimized
                className="size-10 rounded-lg border border-border object-cover flex-shrink-0"
              />
            ) : (
              <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <div className="min-w-0">
              <p className="font-normal text-foreground text-sm truncate">{file.name}</p>
              <p className="text-xs text-muted-foreground">{formatFileSize(file.size)}</p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={(e) => {
              e.stopPropagation();
              setRejected(false);
              onFileClear();
            }}
            aria-label={tAria('removeFile')}
            className="flex-shrink-0"
          >
            <X className="size-5" />
          </Button>
        </div>
      ) : (
        <>
          <Button
            type="button"
            variant="outline"
            size="xl"
            onClick={() => document.getElementById(inputId)?.click()}
            className="upload-btn w-full gap-2 border-accent bg-card hover:bg-accent/5 max-md:h-auto max-md:whitespace-normal"
          >
            <Icon className="size-5 text-muted-foreground" />
            <span className="font-normal text-foreground">{label}</span>
            <span className="hidden md:inline text-muted-foreground">{t('dragHint')}</span>
          </Button>
          {rejected && (
            <p role="alert" className="text-xs text-destructive text-center mt-2">
              {t('invalidType')}
            </p>
          )}
          {hint && <p className="text-xs text-muted-foreground text-center mt-2">{hint}</p>}
        </>
      )}
    </div>
  );
}
