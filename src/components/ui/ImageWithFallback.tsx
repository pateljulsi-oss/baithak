import React, { useEffect, useState } from 'react';
import { Landmark } from 'lucide-react';

interface ImageWithFallbackProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
}

export const ImageWithFallback: React.FC<ImageWithFallbackProps> = ({
  src,
  alt,
  className = '',
  fallbackTitle,
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed || !src) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#EAE0CE] via-[#F7F3EA] to-[#D9C5A5] text-[#35463D] p-6 text-center ${className}`}
      >
        <Landmark className="h-8 w-8 text-[#B68A50] mb-2" strokeWidth={1.5} />
        {fallbackTitle && (
          <span className="font-editorial text-lg font-semibold text-[#302C27]">
            {fallbackTitle}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};
