/**
 * Privacy-first local AI Face Avatar storage.
 * Raw 360° scan frames remain transient in memory only and are never saved.
 * Only the finalized avatar approved by the user is persisted locally.
 */

export type AvatarStylePreset = 'cyber' | 'hologram' | 'studio';

export interface SavedUserAvatar {
  id: string;
  createdAt: number;
  approved: true;
  portraitDataUrl: string;
  anglesCaptured: number;
  style: AvatarStylePreset;
  accentColor?: string;
  useOnMainStage: boolean;
}

export const AVATAR_STORAGE_KEY = 'myraa.user.avatar.v1';

export function loadSavedAvatar(): SavedUserAvatar | null {
  try {
    const raw = window.localStorage.getItem(AVATAR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedUserAvatar>;
    if (!parsed || parsed.approved !== true || typeof parsed.portraitDataUrl !== 'string' || !parsed.portraitDataUrl.startsWith('data:image/')) {
      return null;
    }
    return {
      id: typeof parsed.id === 'string' && parsed.id ? parsed.id : 'user-avatar',
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      approved: true,
      portraitDataUrl: parsed.portraitDataUrl,
      anglesCaptured: typeof parsed.anglesCaptured === 'number' ? parsed.anglesCaptured : 5,
      style: parsed.style === 'hologram' || parsed.style === 'studio' ? parsed.style : 'cyber',
      accentColor: typeof parsed.accentColor === 'string' ? parsed.accentColor : undefined,
      useOnMainStage: parsed.useOnMainStage !== false,
    };
  } catch {
    return null;
  }
}

export function saveApprovedAvatar(avatar: Omit<SavedUserAvatar, 'id' | 'createdAt' | 'approved'> & { id?: string }): SavedUserAvatar {
  const clean: SavedUserAvatar = {
    id: avatar.id || `avatar-${Date.now()}`,
    createdAt: Date.now(),
    approved: true,
    portraitDataUrl: avatar.portraitDataUrl,
    anglesCaptured: avatar.anglesCaptured,
    style: avatar.style,
    accentColor: avatar.accentColor,
    useOnMainStage: avatar.useOnMainStage !== false,
  };
  try {
    window.localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    /* storage quota fallback handled gracefully */
  }
  return clean;
}

export function updateAvatarStagePreference(useOnMainStage: boolean): SavedUserAvatar | null {
  const existing = loadSavedAvatar();
  if (!existing) return null;
  const updated: SavedUserAvatar = { ...existing, useOnMainStage };
  try {
    window.localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    /* ignore */
  }
  return updated;
}

export function deleteSavedAvatar(): void {
  try {
    window.localStorage.removeItem(AVATAR_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
