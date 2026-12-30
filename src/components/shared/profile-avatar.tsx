'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Camera, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { fetchWithRetry } from '@/lib/utils/fetch-with-retry';
import { acceptAttribute, checkFile, maxMb, PROFILE_IMAGE_FILE_RULE } from '@/lib/utils/upload-rules';

interface ProfileAvatarProps {
  name?: string | null;
  email?: string | null;
  image?: string | null;
  size?: 'sm' | 'lg';
  editable?: boolean;
}

function getInitials(name?: string | null, email?: string | null) {
  if (name)
    return name
      .split(' ')
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase();
  return email?.[0]?.toUpperCase() ?? '?';
}

export function ProfileAvatar({ name, email, image, size = 'sm', editable = false }: ProfileAvatarProps) {
  const tAria = useTranslations('common.aria');
  const uploadedUrl = useQuery(api.users.getProfileImageUrl);
  const generateUploadUrl = useMutation(api.users.generateProfileImageUploadUrl);
  const updateProfileImage = useMutation(api.users.updateProfileImage);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tErrors = useTranslations('errors');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const isLg = size === 'lg';
  const sizeClass = isLg ? 'size-20' : 'size-8';
  const textClass = isLg ? 'text-2xl' : 'text-xs';
  const imageUrl = uploadedUrl ?? image;

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset so picking the same file again re-triggers onChange.
    e.target.value = '';
    if (!file || isUploading) return;
    // Same rule the server's upload guard applies, worded here before any upload.
    const check = checkFile(file, PROFILE_IMAGE_FILE_RULE);
    if (!check.valid) {
      setUploadError(
        check.reason === 'size'
          ? tErrors('validation.cvFileTooLarge', { maxMb: maxMb(PROFILE_IMAGE_FILE_RULE) })
          : tErrors('validation.invalidFileType'),
      );
      return;
    }

    setIsUploading(true);
    setUploadError(null);
    try {
      const uploadUrl = await generateUploadUrl();
      const res = await fetchWithRetry(uploadUrl, {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      if (!res.ok) throw new Error(`upload_failed_${res.status}`);
      const { storageId } = (await res.json()) as { storageId: Id<'_storage'> };
      await updateProfileImage({ storageId });
    } catch (error) {
      console.error('Avatar upload failed:', error);
      setUploadError(tErrors('api.generic'));
    } finally {
      setIsUploading(false);
    }
  };

  const openPicker = () => {
    if (!isUploading) fileInputRef.current?.click();
  };

  return (
    <div
      className={cn('relative rounded-full overflow-hidden shrink-0', sizeClass, editable && 'cursor-pointer group')}
      onClick={editable ? openPicker : undefined}
      onKeyDown={
        editable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') openPicker();
            }
          : undefined
      }
      // Only the editable avatar is a control; elsewhere it is an image inside a link or menu trigger.
      role={editable ? 'button' : 'img'}
      aria-busy={isUploading || undefined}
      aria-label={editable ? tAria('changeAvatar') : tAria('avatar')}
      tabIndex={editable ? 0 : undefined}
    >
      {imageUrl ? (
        <Image src={imageUrl} alt={tAria('avatar')} fill className="object-cover" sizes={isLg ? '80px' : '32px'} />
      ) : (
        <div className="size-full rounded-full bg-accent/10 border-2 border-accent/30 flex items-center justify-center">
          <span className={cn('font-display font-bold text-accent-link', textClass)}>{getInitials(name, email)}</span>
        </div>
      )}
      {editable && (
        <>
          <div
            className={cn(
              'absolute inset-0 bg-black/40 transition-opacity flex items-center justify-center',
              isUploading ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
            )}
          >
            {isUploading ? (
              <Loader2 className={cn('text-white animate-spin', isLg ? 'size-6' : 'size-3')} />
            ) : (
              <Camera className={cn('text-white', isLg ? 'size-6' : 'size-3')} />
            )}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept={acceptAttribute(PROFILE_IMAGE_FILE_RULE)}
            className="hidden"
            onChange={handleUpload}
            disabled={isUploading}
            aria-label={tAria('uploadAvatar')}
          />
          {uploadError && (
            <span role="alert" className="sr-only">
              {uploadError}
            </span>
          )}
        </>
      )}
    </div>
  );
}
