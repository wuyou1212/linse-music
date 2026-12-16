import { useState } from 'react';
import { Disc3, Radio } from 'lucide-react';
import { buildProxiedArtworkUrl } from '@/services/httpBridge';
import { cn } from '@/lib/utils';

interface TrackArtworkProps {
  src?: string;
  alt: string;
  isLive?: boolean;
  className?: string;
  imgClassName?: string;
}

export function TrackArtwork({
  src,
  alt,
  isLive = false,
  className,
  imgClassName,
}: TrackArtworkProps) {
  const [failed, setFailed] = useState(false);
  const proxied = src && !failed ? buildProxiedArtworkUrl(src) : '';

  return (
    <div
      className={cn(
        'relative overflow-hidden bg-gradient-to-br from-zinc-800/90 via-zinc-900 to-black flex items-center justify-center shrink-0',
        className,
      )}
    >
      {proxied ? (
        <img
          src={proxied}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={cn('h-full w-full object-cover', imgClassName)}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_30%_30%,color-mix(in_srgb,var(--linse-accent-1)_32%,transparent),transparent_65%),linear-gradient(145deg,#131622,#09090b)]">
          {isLive ? (
            <Radio className="h-[42%] w-[42%] text-cyan-300/80" />
          ) : (
            <Disc3 className="h-[44%] w-[44%] text-white/45" />
          )}
        </div>
      )}
    </div>
  );
}
