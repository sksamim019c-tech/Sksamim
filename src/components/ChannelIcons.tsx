import React from 'react';

export const BRAND_NAME = 'DARK MASK AI';
export const DEVELOPER_CREDIT = 'SK SEFA OFFICIAL';
export const YOUTUBE_CHANNEL_URL = 'https://youtube.com/@hackingcyber-q4s?si=Vmg_4FRyEMrYpVWd';
export const FOUNDER_YOUTUBE_URL = 'https://youtube.com/@sksefa.official?si=jcT_USKQIToKz6Uo';
export const GAMING_YOUTUBE_URL = 'https://youtube.com/@nova_proxy__.ios_007?si=pPDB5GM52cbdPs9d';
export const WHATSAPP_GROUP_1_URL = 'https://chat.whatsapp.com/CIXDNgeHjgk9hAVH8PWWgm?s=cl&p=a&iam=2';
export const WHATSAPP_GROUP_2_URL = 'https://chat.whatsapp.com/J0WvMT6gIBCKWGrpdoxgOj?s=cl&p=a&iam=2';

export const ALLOWED_EXTERNAL_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'whatsapp.com',
  'www.whatsapp.com',
  'chat.whatsapp.com',
  'wa.me',
  'aistudio.google.com',
  'console.cloud.google.com',
  'foursquare.com',
  'www.foursquare.com',
  'unsplash.com',
  'www.unsplash.com',
  'pexels.com',
  'www.pexels.com',
  'pixabay.com',
  'www.pixabay.com',
  'developers.giphy.com',
  'giphy.com',
  'developers.google.com',
]);

export function isValidWhatsAppChannelUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'whatsapp.com' || host === 'www.whatsapp.com' || host === 'chat.whatsapp.com' || host === 'wa.me';
  } catch {
    return false;
  }
}

export function isAllowedExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' && ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function YouTubeBrandIcon({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814Z"
        fill="#FF0000"
      />
      <path d="M9.545 15.568V8.432L15.818 12l-6.273 3.568Z" fill="#FFFFFF" />
    </svg>
  );
}

export function WhatsAppBrandIcon({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M12 2a10 10 0 0 0-8.66 15l-1.3 4.75 4.86-1.27A10 10 0 1 0 12 2Z"
        fill="#25D366"
      />
      <path
        d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.08-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.18-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.18.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.21-.24-.58-.49-.5-.67-.51-.17-.01-.37-.01-.57-.01-.2 0-.52.08-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.3.17-1.42-.07-.12-.27-.2-.57-.35Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}
