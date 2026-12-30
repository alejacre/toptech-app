'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import Image from 'next/image';
import { m, AnimatePresence } from 'framer-motion';
import { ImagePlus, X, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  compressImage,
  validateImageFile,
  getImageFromClipboard,
  type CompressedImage,
} from '@/lib/utils/image-compression';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ScreenshotUploadProps {
  screenshots: CompressedImage[];
  onAdd: (image: CompressedImage) => void;
  onRemove: (index: number) => void;
  maxCount?: number;
  disabled?: boolean;
}

export function ScreenshotUpload({
  screenshots,
  onAdd,
  onRemove,
  maxCount = 2,
  disabled = false,
}: ScreenshotUploadProps): React.ReactNode {
  const tScreenshots = useTranslations('tools.common.screenshots');
  const tAria = useTranslations('common.aria');
  const [isDragging, setIsDragging] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropZoneRef = useRef<HTMLDivElement>(null);

  const canAddMore = screenshots.length < maxCount;

  const processFile = useCallback(
    async (file: File) => {
      if (!canAddMore) return;

      setError(null);
      const validation = validateImageFile(file);

      if (!validation.valid) {
        setError(tScreenshots(validation.reason === 'size' ? 'tooLarge' : 'invalidFile'));
        return;
      }

      setIsCompressing(true);

      try {
        const compressed = await compressImage(file);
        onAdd(compressed);
      } catch {
        setError(tScreenshots('processingError'));
      } finally {
        setIsCompressing(false);
      }
    },
    [canAddMore, onAdd, tScreenshots],
  );

  // Handle paste events (desktop)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (disabled || !canAddMore) return;

      const file = getImageFromClipboard(e);
      if (file) {
        e.preventDefault();
        void processFile(file);
      }
    };

    document.addEventListener('paste', handlePaste);
    return () => document.removeEventListener('paste', handlePaste);
  }, [disabled, canAddMore, processFile]);

  // Drag and drop handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!disabled && canAddMore) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    if (disabled || !canAddMore) return;

    const file = e.dataTransfer.files[0];
    if (file) {
      void processFile(file);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processFile(file);
    }
    // Reset input so same file can be selected again
    e.target.value = '';
  };

  const openFilePicker = () => {
    if (!disabled && canAddMore) {
      fileInputRef.current?.click();
    }
  };

  // Check if on mobile
  const isMobile = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

  function getDropZoneText(compressing: boolean, dragging: boolean): string {
    if (compressing) return tScreenshots('processing');
    if (dragging) return tScreenshots('dropHere');
    return tScreenshots('dragOrClick');
  }

  return (
    <div className="space-y-3">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={handleFileSelect}
        className="hidden"
        aria-label={tAria('uploadScreenshot')}
        disabled={disabled}
      />

      {/* Thumbnails */}
      {screenshots.length > 0 && (
        <div className="flex gap-2">
          <AnimatePresence>
            {screenshots.map((img, index) => (
              <m.div
                key={index}
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.8, opacity: 0 }}
                className="relative"
              >
                <div className="size-16 rounded-lg overflow-hidden border border-border bg-secondary">
                  <Image
                    src={img.base64}
                    alt={tScreenshots('alt', { index: index + 1 })}
                    width={64}
                    height={64}
                    unoptimized
                    className="size-full object-cover"
                  />
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  size="icon-sm"
                  onClick={() => onRemove(index)}
                  disabled={disabled}
                  aria-label={tAria('removeFile')}
                  className="absolute -right-1.5 -top-1.5 rounded-full"
                >
                  <X className="size-3" />
                </Button>
              </m.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      {/* Upload zone / button */}
      {canAddMore && (
        <>
          {isMobile ? (
            // Mobile: Simple button - centered
            <Button
              type="button"
              variant="outline"
              onClick={openFilePicker}
              disabled={disabled || isCompressing}
              className={cn(
                'flex items-center justify-center gap-2 border-dashed transition-colors w-full',
                'border-border text-muted-foreground hover:border-accent hover:text-accent-link',
                disabled && 'opacity-50 cursor-not-allowed',
              )}
            >
              {isCompressing ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
              {isCompressing ? tScreenshots('processing') : tScreenshots('addImage')}
            </Button>
          ) : (
            // Desktop: Drop zone
            <div
              ref={dropZoneRef}
              role="button"
              tabIndex={0}
              onClick={openFilePicker}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') openFilePicker();
              }}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                'flex flex-col items-center justify-center gap-2 px-4 py-4 rounded-lg border border-dashed cursor-pointer transition-colors',
                isDragging
                  ? 'border-accent bg-accent/5 text-accent-link'
                  : 'border-border text-muted-foreground hover:border-accent/50 hover:text-foreground',
                disabled && 'opacity-50 cursor-not-allowed',
              )}
            >
              {isCompressing ? (
                <Loader2 className="size-5 animate-spin text-accent-link" />
              ) : (
                <ImagePlus className="size-5" />
              )}
              <span className="text-sm">{getDropZoneText(isCompressing, isDragging)}</span>
            </div>
          )}
        </>
      )}

      {/* Error message */}
      <AnimatePresence>
        {error && (
          <m.p
            initial={{ opacity: 0, y: -5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -5 }}
            className="text-sm text-destructive"
          >
            {error}
          </m.p>
        )}
      </AnimatePresence>

      {/* Remaining count hint */}
      {screenshots.length > 0 && canAddMore && (
        <p className="text-xs text-muted-foreground">
          {tScreenshots('remaining', { count: maxCount - screenshots.length })}
        </p>
      )}
    </div>
  );
}
