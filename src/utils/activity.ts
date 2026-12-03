import { createAppActivityMessage } from '@development-awareness/lab-contract';
import {
  getVerifiedHostOrigin,
  isAllowedHostOrigin,
  setVerifiedHostOrigin,
} from '../bridge/originGuard';

export type FeasoActivityEvent =
  | 'app_loaded'
  | 'deal_template_loaded'
  | 'document_ingested'
  | 'reverse_solve_run'
  | 'monte_carlo_run'
  | 'pack_exported'
  | 'deal_saved';

export type ActivityMetaValue = string | number | boolean;
export type ActivityMeta = Record<string, ActivityMetaValue>;

export const ACTIVITY_ENDPOINT =
  'https://development-awareness-website.vercel.app/api/activity';
export const ACTIVITY_SOURCE = 'feaso' as const;
export const ACTIVITY_APP_ID = 'feasolab-au' as const;
const ANON_SESSION_STORAGE_KEY = 'da_feaso_anon_session_v1';

const BLOCKED_META_KEYS = new Set([
  'email',
  'name',
  'dealname',
  'projectname',
  'filename',
  'file',
  'address',
  'notes',
  'note',
  'token',
  'accesstoken',
  'refreshtoken',
  'password',
  'userid',
  'user_id',
  'ownerid',
  'phone',
  'excerpt',
  'snippet',
]);

let bridgeHostOrigin: string | null = null;
let fallbackSessionId: string | null = null;

export function setActivityBridgeOrigin(origin: string): void {
  if (isAllowedHostOrigin(origin)) {
    bridgeHostOrigin = origin;
    setVerifiedHostOrigin(origin);
  }
}

export function __resetActivityForTests(): void {
  bridgeHostOrigin = null;
  fallbackSessionId = null;
}

function generateAnonUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const arr = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  // Set RFC 4122 version 4 & variant bits
  arr[6] = (arr[6] & 0x0f) | 0x40;
  arr[8] = (arr[8] & 0x3f) | 0x80;
  const hex = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getAnonymousSessionId(): string {
  if (typeof window !== 'undefined') {
    try {
      const existing = window.sessionStorage.getItem(ANON_SESSION_STORAGE_KEY)?.trim();
      if (existing && existing.length >= 16 && existing.length <= 64) {
        return existing;
      }
      const next = generateAnonUuid();
      window.sessionStorage.setItem(ANON_SESSION_STORAGE_KEY, next);
      return next;
    } catch {
      // Fall back to ephemeral in-memory anonymous UUID
    }
  }
  if (!fallbackSessionId) {
    fallbackSessionId = generateAnonUuid();
  }
  return fallbackSessionId;
}

function sanitizeTarget(target?: string): string | undefined {
  if (typeof target !== 'string') return undefined;
  const trimmed = target.trim().replace(/[<>"'`@]/g, '');
  if (!trimmed) return undefined;
  return trimmed.slice(0, 64);
}

function sanitizeMeta(meta?: ActivityMeta): ActivityMeta | undefined {
  if (!meta || typeof meta !== 'object') return undefined;
  const clean: ActivityMeta = {};
  let count = 0;
  for (const [key, val] of Object.entries(meta)) {
    if (count >= 6) break;
    const trimmedKey = key.trim().slice(0, 32);
    const normalizedKey = trimmedKey.toLowerCase();
    if (
      !trimmedKey ||
      !/^[a-zA-Z0-9_-]+$/.test(trimmedKey) ||
      BLOCKED_META_KEYS.has(normalizedKey)
    ) {
      continue;
    }
    if (typeof val === 'string') {
      const v = val.trim().replace(/[<>"'`]/g, '');
      if (v && !v.includes('@')) {
        clean[trimmedKey] = v.slice(0, 48);
        count += 1;
      }
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      clean[trimmedKey] = val;
      count += 1;
    } else if (typeof val === 'boolean') {
      clean[trimmedKey] = val;
      count += 1;
    }
  }
  return count > 0 ? clean : undefined;
}

function detectViewportBucket(): 'mobile' | 'tablet' | 'desktop' {
  if (typeof window === 'undefined') return 'desktop';
  const w = window.innerWidth || 1440;
  if (w < 640) return 'mobile';
  if (w < 1024) return 'tablet';
  return 'desktop';
}

function detectTheme(): 'dark' | 'light' | '' {
  if (typeof document === 'undefined') return '';
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'light' || attr === 'dark' ? attr : '';
}

/**
 * Extract strictly a safe lowercase file extension (never the file name or path).
 */
export function extractSafeFileExtension(fileName: string): string {
  const base = fileName.trim().split(/[\\/]/).pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return 'unknown';
  const ext = base
    .slice(dotIdx + 1)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  return ext || 'unknown';
}

/**
 * Zero-PII anonymous product activity telemetry.
 * - When embedded in Lab Computer OS, relays APP_ACTIVITY through @devaware/os-bridge.
 * - When standalone, sends an anonymous beacon to development-awareness-website /api/activity
 *   with source: 'feaso' and an ephemeral sessionStorage UUID.
 * Never transmits emails, user IDs, deal names, addresses, or document filenames.
 */
export function emitActivity(
  event: FeasoActivityEvent,
  target?: string,
  meta?: ActivityMeta,
): void {
  if (typeof window === 'undefined') return;
  const safeTarget = sanitizeTarget(target);
  const safeMeta = sanitizeMeta(meta);

  const embedded = Boolean(window.parent && window.parent !== window);
  if (embedded) {
    const targetOrigin =
      bridgeHostOrigin && isAllowedHostOrigin(bridgeHostOrigin)
        ? bridgeHostOrigin
        : getVerifiedHostOrigin();
    if (!targetOrigin || !isAllowedHostOrigin(targetOrigin)) {
      return;
    }
    const bridgeMsg = createAppActivityMessage({
      appId: ACTIVITY_APP_ID,
      event,
      ...(safeTarget ? { target: safeTarget } : {}),
      ...(safeMeta ? { meta: safeMeta } : {}),
    });
    try {
      window.parent.postMessage(bridgeMsg, targetOrigin);
    } catch {
      // Non-blocking no-op; never fall back to '*'
    }
    return;
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const theme = detectTheme();
      const payload = JSON.stringify({
        source: ACTIVITY_SOURCE,
        sessionId: getAnonymousSessionId(),
        event,
        ...(safeTarget ? { target: safeTarget } : {}),
        ...(theme ? { theme } : {}),
        viewport: detectViewportBucket(),
        ...(safeMeta ? { meta: safeMeta } : {}),
      });
      navigator.sendBeacon(ACTIVITY_ENDPOINT, payload);
    }
  } catch {
    // Non-blocking telemetry
  }
}
