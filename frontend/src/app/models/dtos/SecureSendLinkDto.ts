import { SharedResourceType } from './ResourceShareDto';

export const GUEST_SHARE_MODES = {
  READ_ONLY: 'View and download',
  VIEW_ONLY: 'View only',
  CONTRIBUTE: 'View, download and add files',
  VIEW_AND_UPLOAD: 'View and add files',
  UPLOAD_ONLY: 'Add files only',
} as const;

export type GuestShareMode = keyof typeof GUEST_SHARE_MODES;

export const GUEST_PERMISSION_OPTIONS = [
  { value: 'VIEW', label: 'Browse and preview', requiresView: false },
  { value: 'DOWNLOAD', label: 'Download', requiresView: true },
  { value: 'UPLOAD', label: 'Add files', requiresView: false },
  { value: 'CREATE_FOLDER', label: 'Create folders', requiresView: true },
  { value: 'RENAME', label: 'Rename items', requiresView: true },
  { value: 'REPLACE', label: 'Edit or replace files', requiresView: true },
  { value: 'DELETE', label: 'Move items to Trash', requiresView: true },
] as const;

export type GuestPermission =
  (typeof GUEST_PERMISSION_OPTIONS)[number]['value'];

/** Everything a guest can be allowed to do, in the order the backend lists it. */
export const ALL_GUEST_PERMISSIONS: GuestPermission[] =
  GUEST_PERMISSION_OPTIONS.map((option) => option.value);

type GuestAccessLevel = 'VIEW' | 'EDIT';

export function permissionsForLevel(
  level: GuestAccessLevel,
): GuestPermission[] {
  return level === 'EDIT' ? [...ALL_GUEST_PERMISSIONS] : ['VIEW', 'DOWNLOAD'];
}

/** Which of the two levels a set of rights is, or CUSTOM for any other combination. */
export function guestAccessLevel(
  permissions: GuestPermission[],
): GuestAccessLevel | 'CUSTOM' {
  const has = (wanted: GuestPermission[]) =>
    wanted.length === permissions.length &&
    wanted.every((permission) => permissions.includes(permission));
  if (has(permissionsForLevel('VIEW'))) return 'VIEW';
  if (has(permissionsForLevel('EDIT'))) return 'EDIT';
  return 'CUSTOM';
}

/** A one-line description of a link's rights for lists and badges. */
export function guestAccessSummary(link: {
  permissions?: GuestPermission[];
  mode?: GuestShareMode;
}): { label: string; icon: string; writes: boolean } {
  const permissions = effectiveGuestPermissions(link);
  const level = guestAccessLevel(permissions);
  if (level === 'VIEW')
    return { label: 'Can view', icon: 'pi-eye', writes: false };
  if (level === 'EDIT')
    return { label: 'Can edit', icon: 'pi-pencil', writes: true };
  if (!permissions.includes('VIEW')) {
    return { label: 'Upload only', icon: 'pi-inbox', writes: true };
  }
  return {
    label: 'Custom access',
    icon: 'pi-sliders-h',
    writes: allowsGuestChanges(permissions),
  };
}

export function effectiveGuestPermissions(link: {
  permissions?: GuestPermission[];
  mode?: GuestShareMode;
}): GuestPermission[] {
  if (link.permissions) return [...link.permissions];
  const mode = link.mode ?? 'READ_ONLY';
  if (mode === 'UPLOAD_ONLY') return ['UPLOAD'];
  const permissions: GuestPermission[] = ['VIEW'];
  if (mode === 'READ_ONLY' || mode === 'CONTRIBUTE')
    permissions.push('DOWNLOAD');
  if (allowsGuestUpload(mode)) permissions.push('UPLOAD');
  return permissions;
}

export function allowsGuestChanges(permissions: GuestPermission[]): boolean {
  return permissions.some(
    (permission) => permission !== 'VIEW' && permission !== 'DOWNLOAD',
  );
}

export interface GuestShareEvent {
  action:
    | 'OPENED'
    | 'DOWNLOADED'
    | 'UPLOADED'
    | 'FOLDER_CREATED'
    | 'RENAMED'
    | 'REPLACED'
    | 'DELETED';
  fileName: string | null;
  occurredAt: string;
}

export function allowsGuestUpload(mode?: GuestShareMode): boolean {
  return (
    mode === 'CONTRIBUTE' ||
    mode === 'VIEW_AND_UPLOAD' ||
    mode === 'UPLOAD_ONLY'
  );
}

export interface SecureSendLinkDto {
  id: string;
  filePath: string;
  fileName: string;
  /** FILE for a single download, FOLDER for a browsable link. */
  resourceType?: SharedResourceType;
  mode?: GuestShareMode;
  permissions?: GuestPermission[];
  shareUrl?: string;
  token?: string;
  /** Null means the link never expires. */
  expiresAt: string | Date | null;
  hasPassword?: boolean;
  isRevoked?: boolean;
  requiresNewLink?: boolean;
  revokedAt?: string | Date | null;
  createdAt: string | Date;
  /** Null if the link has never been opened. */
  lastAccessedAt?: string | Date | null;
}

/**
 * What the public landing page may know about a share before the password is
 * entered. A folder carries no size — that would mean walking the whole subtree.
 */
export interface PublicShareDto {
  fileName: string;
  sizeBytes: number;
  expiresAt: string;
  passwordProtected: boolean;
  resourceType: SharedResourceType;
  mode?: GuestShareMode;
  permissions?: GuestPermission[];
}

export interface CreateSecureSendRequestDto {
  filePath: string;
  /** Omit or null for a link that never expires. */
  expiresAt: string | null;
  password?: string;
  mode?: GuestShareMode;
  permissions?: GuestPermission[];
}
