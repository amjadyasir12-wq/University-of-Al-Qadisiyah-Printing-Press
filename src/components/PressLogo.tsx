import { useState } from 'react';

export const DEFAULT_LOGO_SRC = '/assets/aistudio/_______________d83c4ea6.png';

interface PressLogoProps {
  customLogoUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function PressLogo({
  customLogoUrl,
  size = 'md',
  className = '',
}: PressLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const dims =
    size === 'sm' ? 'h-10 w-10' : size === 'lg' ? 'h-24 w-24' : 'h-13 w-13';

  const activeSrc = customLogoUrl || DEFAULT_LOGO_SRC;

  if (!imgFailed) {
    return (
      <img
        src={activeSrc}
        alt="شعار مطبعة جامعة القادسية"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${dims} rounded-xl object-contain bg-white p-1 border border-neutral-200 dark:border-neutral-700 shadow-xs shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      className={`${dims} rounded-xl bg-[#0E3263] text-white flex items-center justify-center shrink-0 shadow-sm ring-1 ring-black/5 dark:ring-white/10 ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-[74%] h-[74%]"
      >
        <path
          d="M14 16L32 22V48L14 42V16Z"
          fill="white"
          fillOpacity="0.96"
        />
        <path
          d="M50 16L32 22V48L50 42V16Z"
          fill="#199AD6"
        />
      </svg>
    </div>
  );
}
