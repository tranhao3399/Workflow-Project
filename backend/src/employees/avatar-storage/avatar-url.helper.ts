import { basename } from 'node:path';

export function resolvePublicAvatarUrl(avatarKey: string): string {
  const trimmed = avatarKey.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `/uploads/avatars/${encodeURIComponent(basename(trimmed))}`;
}
