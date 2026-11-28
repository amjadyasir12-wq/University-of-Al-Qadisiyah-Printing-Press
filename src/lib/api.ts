export const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '')
  .trim()
  .replace(/\/$/, '');

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export function parseJsonText<T>(
  status: number,
  text: string
): {
  ok: boolean;
  status: number;
  data: (T & { error?: string }) | null;
  isHtml: boolean;
} {
  const trimmed = (text || '').trim();
  const isHtml =
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<');
  if (!trimmed || isHtml) {
    return { ok: false, status, data: null, isHtml };
  }
  try {
    const parsed = JSON.parse(trimmed) as T & { error?: string };
    return {
      ok: status >= 200 && status < 300,
      status,
      data: parsed,
      isHtml: false,
    };
  } catch {
    return { ok: false, status, data: null, isHtml: false };
  }
}
