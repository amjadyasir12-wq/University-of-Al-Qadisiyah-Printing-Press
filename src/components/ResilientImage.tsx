import { useState } from 'react';
import { Printer } from 'lucide-react';

interface ResilientImageProps {
  src: string;
  alt: string;
  className?: string;
  eager?: boolean;
}

export function ResilientImage({
  src,
  alt,
  className = '',
  eager = false,
}: ResilientImageProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0E3263]/15 to-[#199AD6]/15 text-[#0E3263] dark:text-[#38BDF8] p-6 ${className}`}
        role="img"
        aria-label={alt}
      >
        <Printer className="w-8 h-8 mb-2 opacity-75" />
        <span className="text-xs font-semibold text-center opacity-80">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
