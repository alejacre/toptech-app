'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface YouTubeFacadeProps {
  videoId: string;
  /** Accessible name of the iframe; the play button reads `${playLabel}: ${title}`. */
  title: string;
  playLabel: string;
  /** Self-hosted poster, so nothing loads from YouTube (images included) before play. */
  poster: string;
  posterSizes: string;
  onPlay?: () => void;
  className?: string;
}

/**
 * Lightweight facade: a local poster and a play button until the visitor asks
 * for the video. Only then the youtube-nocookie iframe (and its ~1 MB of
 * player JS) loads, as the cookie and privacy pages promise.
 */
export function YouTubeFacade({
  videoId,
  title,
  playLabel,
  poster,
  posterSizes,
  onPlay,
  className,
}: YouTubeFacadeProps): React.ReactNode {
  const [playing, setPlaying] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // When the facade unmounts on play, move focus to the iframe so keyboard
  // users aren't dropped back to <body>.
  useEffect(() => {
    if (playing) iframeRef.current?.focus();
  }, [playing]);

  const handlePlay = (): void => {
    setPlaying(true);
    onPlay?.();
  };

  return (
    <div className={cn('relative aspect-video overflow-hidden rounded-lg bg-secondary', className)}>
      {playing ? (
        <iframe
          ref={iframeRef}
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&modestbranding=1`}
          title={title}
          allow="autoplay; encrypted-media; picture-in-picture; web-share; fullscreen"
          allowFullScreen
          className="absolute inset-0 h-full w-full border-0"
        />
      ) : (
        <Button
          type="button"
          variant="ghost"
          onClick={handlePlay}
          aria-label={`${playLabel}: ${title}`}
          className="group absolute inset-0 block h-full w-full p-0 hover:bg-transparent [&_svg]:size-auto"
        >
          <Image
            src={poster}
            alt=""
            fill
            className="object-cover transition-transform duration-500 group-hover:scale-[1.02]"
            sizes={posterSizes}
          />
          <span className="absolute inset-0 bg-foreground/10 transition-colors duration-300 group-hover:bg-transparent" />
          <span className="absolute left-1/2 top-1/2 flex size-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-accent-lg transition-transform duration-300 group-hover:scale-110 group-focus-visible:scale-110 md:size-20">
            <Play aria-hidden="true" className="size-7 translate-x-0.5 fill-current md:size-9" />
          </span>
        </Button>
      )}
    </div>
  );
}
