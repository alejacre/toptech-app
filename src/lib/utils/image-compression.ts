import { checkFile, FEEDBACK_SCREENSHOT_RULE, type FileCheck } from './upload-rules';

export interface CompressedImage {
  base64: string;
  originalSize: number;
  compressedSize: number;
  width: number;
  height: number;
}

/** A feedback screenshot the browser can take; the caller renders the reason in the active locale. */
export function validateImageFile(file: File): FileCheck {
  return checkFile(file, FEEDBACK_SCREENSHOT_RULE);
}

export function compressImage(
  file: File,
  maxDimension: number = 1200,
  quality: number = 0.8,
): Promise<CompressedImage> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const reader = new FileReader();

    reader.onload = (e) => {
      img.onload = () => {
        try {
          let { width, height } = img;

          if (width > maxDimension || height > maxDimension) {
            if (width > height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;

          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('CANVAS_UNAVAILABLE'));
            return;
          }

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          const base64 = canvas.toDataURL('image/jpeg', quality);
          const compressedSize = Math.round((base64.length * 3) / 4);

          resolve({ base64, originalSize: file.size, compressedSize, width, height });
        } catch (error) {
          reject(error);
        }
      };

      img.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
      img.src = e.target?.result as string;
    };

    reader.onerror = () => reject(new Error('FILE_READ_FAILED'));
    reader.readAsDataURL(file);
  });
}

export function getImageFromClipboard(event: ClipboardEvent): File | null {
  const items = event.clipboardData?.items;
  if (!items) return null;

  for (const item of items) {
    if (item.type.startsWith('image/')) {
      return item.getAsFile();
    }
  }
  return null;
}
