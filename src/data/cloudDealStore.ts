import type { SavedDealRecord } from '../engine/types';
import { validateDealNameInput, validateEmailInput } from '../engine/validation';

export interface FeasoUserSession {
  userId: string;
  email: string;
  displayName: string;
  provider: 'supabase' | 'local-vault';
  accessToken?: string;
  refreshToken?: string;
  isGuest?: boolean;
}

const DB_NAME = 'feasolab_da_vault_v1';
const DB_VERSION = 1;
const STORE_ACCOUNTS = 'accounts';
const STORE_DEALS = 'deals';
const SESSION_STORAGE_KEY = 'feasolab_da_active_session_v1';
const LOCAL_GUEST_ID_KEY = 'feasolab_local_guest_id_v1';

interface LocalAccountRecord {
  email: string;
  userId: string;
  displayName: string;
  saltHex: string;
  passwordHashHex: string;
  createdAt: string;
}

function getSupabaseEnv(): { url: string; anonKey: string } | null {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
  if (!url || !anonKey || !url.startsWith('https://')) return null;
  return { url: url.replace(/\/+$/, ''), anonKey };
}

export function isSupabaseCloudConfigured(): boolean {
  return getSupabaseEnv() !== null;
}

async function sha256Hex(input: string): Promise<string> {
  const enc = new TextEncoder().encode(input);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hash = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < enc.length; i += 1) {
    h ^= enc[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function randomHex(bytes = 10): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// Memory fallback for test environments (jsdom) where IndexedDB is unavailable
const memoryAccounts = new Map<string, LocalAccountRecord>();
const memoryDeals = new Map<string, SavedDealRecord>();
const inFlightHandoffs = new Map<string, Promise<FeasoUserSession>>();
let fallbackGuestId: string | null = null;

export function __resetTestMemoryVault(): void {
  memoryAccounts.clear();
  memoryDeals.clear();
  inFlightHandoffs.clear();
  fallbackGuestId = null;
}

function generateLocalGuestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `local-guest-${crypto.randomUUID()}`;
  }
  return `local-guest-${randomHex(16)}`;
}

export function getOrCreateLocalGuestSession(): FeasoUserSession {
  let guestId: string | null = null;
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(LOCAL_GUEST_ID_KEY)?.trim();
      if (stored && stored.startsWith('local-guest-')) {
        guestId = stored;
      } else {
        guestId = generateLocalGuestId();
        window.localStorage.setItem(LOCAL_GUEST_ID_KEY, guestId);
      }
    } catch {
      // Safe fallback when localStorage is unavailable
    }
  }
  if (!guestId) {
    if (!fallbackGuestId) fallbackGuestId = generateLocalGuestId();
    guestId = fallbackGuestId;
  }
  return {
    userId: guestId,
    email: 'local@feaso.lab',
    displayName: 'Local Workspace',
    provider: 'local-vault',
    isGuest: true,
  };
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_ACCOUNTS)) {
          db.createObjectStore(STORE_ACCOUNTS, { keyPath: 'email' });
        }
        if (!db.objectStoreNames.contains(STORE_DEALS)) {
          const store = db.createObjectStore(STORE_DEALS, { keyPath: 'id' });
          store.createIndex('ownerId', 'ownerId', { unique: false });
        }
      };
      req.addEventListener('success', () => resolve(req.result));
      req.addEventListener('error', () => resolve(null));
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openVaultDb();
  if (!db) {
    if (storeName === STORE_ACCOUNTS) return (memoryAccounts.get(key) as T | undefined) ?? null;
    return (memoryDeals.get(key) as T | undefined) ?? null;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.addEventListener('success', () => resolve((req.result as T | undefined) ?? null));
    req.addEventListener('error', () => resolve(null));
  });
}

async function idbPut<T>(storeName: string, value: T, keyForMemory: string): Promise<void> {
  const db = await openVaultDb();
  if (!db) {
    if (storeName === STORE_ACCOUNTS) {
      memoryAccounts.set(keyForMemory, value as unknown as LocalAccountRecord);
    } else {
      memoryDeals.set(keyForMemory, value as unknown as SavedDealRecord);
    }
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.addEventListener('complete', () => resolve());
    tx.addEventListener('error', () =>
      reject(new Error('Storage could not save this feasibility. Please retry.')),
    );
  });
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const db = await openVaultDb();
  if (!db) {
    if (storeName === STORE_DEALS) memoryDeals.delete(key);
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.addEventListener('complete', () => resolve());
    tx.addEventListener('error', () =>
      reject(new Error('Could not remove feasibility record. Please retry.')),
    );
  });
}

async function idbGetDealsForOwner(ownerId: string): Promise<SavedDealRecord[]> {
  const db = await openVaultDb();
  if (!db) {
    return Array.from(memoryDeals.values())
      .filter((d) => d.ownerId === ownerId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_DEALS, 'readonly');
    const idx = tx.objectStore(STORE_DEALS).index('ownerId');
    const req = idx.getAll(IDBKeyRange.only(ownerId));
    req.addEventListener('success', () => {
      const list = ((req.result as SavedDealRecord[]) ?? [])
        .filter((d) => d.ownerId === ownerId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      resolve(list);
    });
    req.addEventListener('error', () => resolve([]));
  });
}

export function loadActiveSession(): FeasoUserSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FeasoUserSession;
    if (!parsed?.userId || !parsed?.email) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function loadOrCreateActiveSession(): FeasoUserSession {
  return loadActiveSession() ?? getOrCreateLocalGuestSession();
}

function persistSession(session: FeasoUserSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session) window.localStorage.removeItem(SESSION_STORAGE_KEY);
    else window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Safe no-op if storage unavailable
  }
}

export function signOutUser(): void {
  persistSession(null);
}

export function getActiveAccessToken(): string | null {
  const session = loadActiveSession();
  if (!session || session.isGuest || session.provider !== 'supabase' || !session.accessToken) {
    return null;
  }
  return session.accessToken;
}

export function applySupabaseSession(input: {
  access_token: string;
  refresh_token: string;
  user: { id: string; email: string; display_name?: string };
}): FeasoUserSession {
  const normalizedEmail = input.user.email.trim().toLowerCase();
  const displayName =
    input.user.display_name?.trim() || normalizedEmail.split('@')[0] || 'Lab Account';
  const session: FeasoUserSession = {
    userId: input.user.id,
    email: normalizedEmail,
    displayName,
    provider: 'supabase',
    accessToken: input.access_token,
    refreshToken: input.refresh_token,
    isGuest: false,
  };
  persistSession(session);
  return session;
}

/**
 * Exchange a single-use OS Bridge handoff code via /api/auth-exchange
 * and immediately activate the user's Supabase Cloud Vault session.
 * Deduplicates concurrent/duplicate handoff messages by code to prevent double exchanges.
 */
export async function exchangeAuthHandoffCode(handoffCode: string): Promise<FeasoUserSession> {
  const cleanCode = handoffCode.trim();
  if (cleanCode.length < 32 || cleanCode.length > 128) {
    throw new Error('Invalid handoff code.');
  }

  const existing = inFlightHandoffs.get(cleanCode);
  if (existing) return existing;

  const work = (async () => {
    const res = await fetch('/api/auth-exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handoffCode: cleanCode }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      access_token?: string;
      refresh_token?: string;
      user?: { id?: string; email?: string; display_name?: string };
      error?: string;
    };
    if (
      !res.ok ||
      !body.ok ||
      !body.access_token ||
      !body.refresh_token ||
      !body.user?.id ||
      !body.user?.email
    ) {
      throw new Error(body.error || 'Could not complete Lab Account sign-in. Please retry.');
    }
    return applySupabaseSession({
      access_token: body.access_token,
      refresh_token: body.refresh_token,
      user: {
        id: body.user.id,
        email: body.user.email,
        display_name: body.user.display_name,
      },
    });
  })();

  inFlightHandoffs.set(cleanCode, work);
  try {
    return await work;
  } catch (err) {
    inFlightHandoffs.delete(cleanCode);
    throw err;
  }
}

export async function signUpAccount(input: {
  email: string;
  password: string;
  displayName: string;
}): Promise<FeasoUserSession> {
  const emailErr = validateEmailInput(input.email);
  if (emailErr) throw new Error(emailErr);
  if (!input.password || input.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  const cleanName = input.displayName.trim();
  if (!cleanName || !/[a-zA-Z0-9]/.test(cleanName)) {
    throw new Error('Enter your name or company name using letters or numbers.');
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const supa = getSupabaseEnv();

  if (supa) {
    const res = await fetch(`${supa.url}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        apikey: supa.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: normalizedEmail,
        password: input.password,
        data: { display_name: cleanName },
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      user?: { id?: string };
      error_description?: string;
      msg?: string;
    };
    if (!res.ok) {
      throw new Error(
        body.error_description || body.msg || 'Cloud sign-up is currently unavailable. Please retry.',
      );
    }
    if (!body.user?.id || !body.access_token) {
      throw new Error(
        'Account created. Confirm your email link or sign in with your email and password.',
      );
    }
    const session: FeasoUserSession = {
      userId: body.user.id,
      email: normalizedEmail,
      displayName: cleanName,
      provider: 'supabase',
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
    };
    persistSession(session);
    return session;
  }

  const existing = await idbGet<LocalAccountRecord>(STORE_ACCOUNTS, normalizedEmail);
  if (existing) {
    throw new Error('An account with that email already exists. Sign in instead.');
  }

  const saltHex = randomHex(16);
  const passwordHashHex = await sha256Hex(`${saltHex}:${input.password}`);
  const account: LocalAccountRecord = {
    email: normalizedEmail,
    userId: `usr_${randomHex(10)}`,
    displayName: cleanName,
    saltHex,
    passwordHashHex,
    createdAt: new Date().toISOString(),
  };
  await idbPut(STORE_ACCOUNTS, account, normalizedEmail);

  const session: FeasoUserSession = {
    userId: account.userId,
    email: account.email,
    displayName: account.displayName,
    provider: 'local-vault',
  };
  persistSession(session);
  return session;
}

export async function signInAccount(input: {
  email: string;
  password: string;
}): Promise<FeasoUserSession> {
  const emailErr = validateEmailInput(input.email);
  if (emailErr) throw new Error(emailErr);
  if (!input.password) {
    throw new Error('Enter your password.');
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const supa = getSupabaseEnv();

  if (supa) {
    const res = await fetch(`${supa.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: supa.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: normalizedEmail, password: input.password }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      user?: { id?: string; user_metadata?: { display_name?: string } };
      error_description?: string;
    };
    if (!res.ok || !body.access_token || !body.user?.id) {
      throw new Error(body.error_description || 'Incorrect email or password.');
    }
    const session: FeasoUserSession = {
      userId: body.user.id,
      email: normalizedEmail,
      displayName: body.user.user_metadata?.display_name || normalizedEmail.split('@')[0],
      provider: 'supabase',
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
    };
    persistSession(session);
    return session;
  }

  const existing = await idbGet<LocalAccountRecord>(STORE_ACCOUNTS, normalizedEmail);
  if (!existing) {
    throw new Error('No account found for that email. Create an account first.');
  }
  const hash = await sha256Hex(`${existing.saltHex}:${input.password}`);
  if (hash !== existing.passwordHashHex) {
    throw new Error('Incorrect email or password.');
  }

  const session: FeasoUserSession = {
    userId: existing.userId,
    email: existing.email,
    displayName: existing.displayName,
    provider: 'local-vault',
  };
  persistSession(session);
  return session;
}

const inFlightSaves = new Map<string, Promise<SavedDealRecord>>();

export async function listUserDeals(session: FeasoUserSession): Promise<SavedDealRecord[]> {
  if (!session?.userId) return [];
  const supa = getSupabaseEnv();
  if (supa && session.provider === 'supabase' && session.accessToken) {
    const res = await fetch(
      `${supa.url}/rest/v1/feasolab_deals?select=payload&order=updated_at.desc`,
      {
        headers: {
          apikey: supa.anonKey,
          Authorization: `Bearer ${session.accessToken}`,
        },
      },
    );
    if (!res.ok) {
      throw new Error('Could not load saved feasibilities from cloud storage. Please retry.');
    }
    const rows = (await res.json()) as Array<{ payload: SavedDealRecord }>;
    return rows.map((r) => r.payload).filter((d) => d && d.ownerId === session.userId);
  }
  return idbGetDealsForOwner(session.userId);
}

/**
 * Strict Private Data Wall lookup by direct deal URL/ID.
 * Always returns null when unauthenticated or when owned by another account.
 */
export async function getPrivateDealById(
  session: FeasoUserSession | null,
  dealId: string,
): Promise<SavedDealRecord | null> {
  if (!session?.userId || !dealId.trim()) return null;
  const supa = getSupabaseEnv();

  if (supa && session.provider === 'supabase' && session.accessToken) {
    const res = await fetch(
      `${supa.url}/rest/v1/feasolab_deals?id=eq.${encodeURIComponent(dealId)}&select=payload&limit=1`,
      {
        headers: {
          apikey: supa.anonKey,
          Authorization: `Bearer ${session.accessToken}`,
        },
      },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ payload: SavedDealRecord }>;
    const found = rows[0]?.payload ?? null;
    if (!found || found.ownerId !== session.userId) return null;
    return found;
  }

  const local = await idbGet<SavedDealRecord>(STORE_DEALS, dealId);
  if (!local || local.ownerId !== session.userId) return null;
  return local;
}

export async function saveUserDealIdempotent(
  session: FeasoUserSession,
  dealInput: Omit<SavedDealRecord, 'ownerId' | 'createdAt' | 'updatedAt'> & {
    createdAt?: string;
  },
  idempotencyKey: string,
): Promise<SavedDealRecord> {
  if (!session?.userId) {
    throw new Error('Sign in to save your feasibility securely.');
  }
  const nameErr = validateDealNameInput(dealInput.name);
  if (nameErr) throw new Error(nameErr);

  const lockKey = `${session.userId}:${idempotencyKey}`;
  const inFlight = inFlightSaves.get(lockKey);
  if (inFlight) return inFlight;

  const work = (async () => {
    const now = new Date().toISOString();
    const existingList = await listUserDeals(session);
    const byIdem = existingList.find(
      (d) => d.idempotencyKey && d.idempotencyKey === idempotencyKey,
    );
    if (byIdem) return byIdem;

    const existingById = existingList.find((d) => d.id === dealInput.id);
    const record: SavedDealRecord = {
      ...dealInput,
      id: existingById ? existingById.id : dealInput.id || `fl_${randomHex(8)}`,
      ownerId: session.userId,
      idempotencyKey,
      name: dealInput.name.trim(),
      createdAt: existingById?.createdAt || dealInput.createdAt || now,
      updatedAt: now,
    };

    const supa = getSupabaseEnv();
    if (supa && session.provider === 'supabase' && session.accessToken) {
      const row = {
        id: record.id,
        user_id: session.userId,
        idempotency_key: idempotencyKey,
        name: record.name,
        state: record.state,
        asset_class: record.assetClass,
        exit_mode: record.exitMode,
        grv_aud: Math.round(record.summary.grvAud),
        tdc_aud: Math.round(record.summary.tdcAud),
        dev_margin_pct: Number(record.summary.devMarginPct.toFixed(2)),
        verdict: record.summary.verdict,
        payload: record,
        updated_at: now,
      };
      const res = await fetch(`${supa.url}/rest/v1/feasolab_deals?on_conflict=id`, {
        method: 'POST',
        headers: {
          apikey: supa.anonKey,
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(row),
      });
      if (!res.ok) {
        throw new Error(
          'Cloud storage is temporarily unavailable. Your current model remains intact on screen — please retry.',
        );
      }
      return record;
    }

    const rawExisting = await idbGet<SavedDealRecord>(STORE_DEALS, record.id);
    if (rawExisting && rawExisting.ownerId !== session.userId) {
      record.id = `fl_${randomHex(8)}`;
    }
    await idbPut(STORE_DEALS, record, record.id);
    return record;
  })();

  inFlightSaves.set(lockKey, work);
  try {
    return await work;
  } finally {
    inFlightSaves.delete(lockKey);
  }
}

export async function deleteUserDeal(
  session: FeasoUserSession,
  dealId: string,
): Promise<void> {
  if (!session?.userId) throw new Error('Sign in first.');
  const supa = getSupabaseEnv();
  if (supa && session.provider === 'supabase' && session.accessToken) {
    const res = await fetch(
      `${supa.url}/rest/v1/feasolab_deals?id=eq.${encodeURIComponent(dealId)}&user_id=eq.${encodeURIComponent(session.userId)}`,
      {
        method: 'DELETE',
        headers: {
          apikey: supa.anonKey,
          Authorization: `Bearer ${session.accessToken}`,
        },
      },
    );
    if (!res.ok) {
      throw new Error('Could not delete feasibility right now. Please retry.');
    }
    return;
  }

  const existing = await idbGet<SavedDealRecord>(STORE_DEALS, dealId);
  if (!existing || existing.ownerId !== session.userId) {
    throw new Error('You do not have permission to delete this feasibility.');
  }
  await idbDelete(STORE_DEALS, dealId);
}
