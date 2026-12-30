'use client';

import { useTranslations } from 'next-intl';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';
import { LANDING_VERSION } from '@/components/landing/shared/constants';
import { YouTubeFacade } from '@/components/shared/youtube-facade';
import { VSL_VIDEO_ID } from '@/lib/constants/vsl';

/**
 * Self-hosted poster: a frame of the video cropped above the burned-in
 * subtitles, served through next/image (AVIF/WebP) so the page's largest
 * paint never waits on YouTube. Replace it when the video changes.
 */
export const VSL_POSTER = '/images/vsl-poster.webp';

interface VslPlayerProps {
  /** Accessible name for the iframe and the play button. */
  title: string;
  className?: string;
  /** Section reported with the `vsl_play` event. */
  section: 'how_it_works';
}

/** The landing video behind the click-to-load facade (`YouTubeFacade`). */
export function VslPlayer({ title, className, section }: VslPlayerProps): React.ReactNode {
  const t = useTranslations('landing.vsl');
  const { captureEvent } = usePostHogCapture();

  return (
    <YouTubeFacade
      videoId={VSL_VIDEO_ID}
      title={title}
      playLabel={t('playLabel')}
      poster={VSL_POSTER}
      posterSizes="(max-width: 1024px) calc(100vw - 2rem), 600px"
      onPlay={() => captureEvent('vsl_play', { video_id: VSL_VIDEO_ID, section, landing_version: LANDING_VERSION })}
      className={className}
    />
  );
}
