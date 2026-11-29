import type { ComparableProject } from '../engine/submarketIntel';
import {
  validatePostMortemInput,
  type PostMortemRecord,
} from '../engine/postMortemEngine';
import type { FeasoUserSession } from './cloudDealStore';

const DB_NAME = 'feasolab_da_enterprise_v2';
const DB_VERSION = 1;
const STORE_PM = 'post_mortems';
const STORE_COMPS = 'submarket_comps';

interface OwnedPostMortem extends PostMortemRecord {
  ownerId: string;
  idempotencyKey?: string;
}

interface OwnedComparable extends ComparableProject {
  ownerId: string;
  idempotencyKey?: string;
}

const memPm = new Map<string, OwnedPostMortem>();
const memComps = new Map<string, OwnedComparable>();
const inFlightPmKeys = new Map<string, Promise<PostMortemRecord>>();
const inFlightCompKeys = new Map<string, Promise<ComparableProject>>();

export function __resetTestEnterpriseVault(): void {
  memPm.clear();
  memComps.clear();
  inFlightPmKeys.clear();
  inFlightCompKeys.clear();
}

function getSupabaseEnv(): { url: string; anonKey: string } | null {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
  if (!url || !anonKey || !url.startsWith('https://')) return null;
  return { url: url.replace(/\/+$/, ''), anonKey };
}

function randomId(prefix: string): string {
  const arr = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return `${prefix}-${Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')}`;
}

function openEnterpriseDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PM)) {
          const s = db.createObjectStore(STORE_PM, { keyPath: 'id' });
          s.createIndex('ownerId', 'ownerId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_COMPS)) {
          const s = db.createObjectStore(STORE_COMPS, { keyPath: 'id' });
          s.createIndex('ownerId', 'ownerId', { unique: false });
        }
      };
      req.addEventListener('success', () => resolve(req.result));
      req.addEventListener('error', () => resolve(null));
    } catch {
      resolve(null);
    }
  });
}

async function listOwned<T extends { ownerId: string }>(
  storeName: string,
  ownerId: string,
  mem: Map<string, T>,
): Promise<T[]> {
  const db = await openEnterpriseDb();
  if (!db) {
    return Array.from(mem.values()).filter((r) => r.ownerId === ownerId);
  }
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const idx = tx.objectStore(storeName).index('ownerId');
    const req = idx.getAll(ownerId);
    req.addEventListener('success', () => resolve((req.result as T[]) ?? []));
    req.addEventListener('error', () => resolve([]));
  });
}

async function putOwned<T extends { id: string; ownerId: string }>(
  storeName: string,
  rec: T,
  mem: Map<string, T>,
): Promise<void> {
  const db = await openEnterpriseDb();
  if (!db) {
    mem.set(rec.id, rec);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(rec);
    tx.addEventListener('complete', () => resolve());
    tx.addEventListener('error', () => reject(new Error('Enterprise vault write failed.')));
  });
}

async function deleteOwned<T extends { id: string; ownerId: string }>(
  storeName: string,
  id: string,
  ownerId: string,
  mem: Map<string, T>,
): Promise<void> {
  const db = await openEnterpriseDb();
  if (!db) {
    const existing = mem.get(id);
    if (existing && existing.ownerId === ownerId) mem.delete(id);
    return;
  }
  const existing = await new Promise<T | null>((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.addEventListener('success', () => resolve((req.result as T | undefined) ?? null));
    req.addEventListener('error', () => resolve(null));
  });
  if (!existing || existing.ownerId !== ownerId) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.addEventListener('complete', () => resolve());
    tx.addEventListener('error', () => resolve());
  });
}

export async function listUserPostMortems(
  session: FeasoUserSession,
): Promise<PostMortemRecord[]> {
  const env = getSupabaseEnv();
  if (env && session.provider === 'supabase' && session.accessToken) {
    try {
      const res = await fetch(
        `${env.url}/rest/v1/feasolab_post_mortems?select=id,payload,created_at&user_id=eq.${encodeURIComponent(session.userId)}&order=created_at.desc`,
        {
          headers: {
            apikey: env.anonKey,
            Authorization: `Bearer ${session.accessToken}`,
          },
        },
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<{ id: string; payload: PostMortemRecord; created_at: string }>;
        return rows.map((r) => ({ ...r.payload, id: r.id, createdAt: r.created_at }));
      }
    } catch {
      // Fall back cleanly to per-user local IndexedDB vault
    }
  }
  const owned = await listOwned<OwnedPostMortem>(STORE_PM, session.userId, memPm);
  return owned
    .map(({ ownerId: _o, idempotencyKey: _k, ...rest }) => rest)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveUserPostMortemIdempotent(
  session: FeasoUserSession,
  draft: Omit<PostMortemRecord, 'id' | 'createdAt'>,
  idempotencyKey: string,
): Promise<PostMortemRecord> {
  const validationErr = validatePostMortemInput(draft);
  if (validationErr) throw new Error(validationErr);

  const scopedKey = `${session.userId}::${idempotencyKey}`;
  const existingFlight = inFlightPmKeys.get(scopedKey);
  if (existingFlight) return existingFlight;

  const task = (async (): Promise<PostMortemRecord> => {
    const existingList = await listOwned<OwnedPostMortem>(STORE_PM, session.userId, memPm);
    const dup = existingList.find((r) => r.idempotencyKey === idempotencyKey);
    if (dup) {
      const { ownerId: _o, idempotencyKey: _k, ...clean } = dup;
      return clean;
    }

    const record: PostMortemRecord = {
      ...draft,
      projectName: draft.projectName.trim(),
      id: randomId('pm'),
      createdAt: new Date().toISOString(),
    };

    const env = getSupabaseEnv();
    if (env && session.provider === 'supabase' && session.accessToken) {
      try {
        await fetch(`${env.url}/rest/v1/feasolab_post_mortems`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: env.anonKey,
            Authorization: `Bearer ${session.accessToken}`,
            Prefer: 'resolution=merge-duplicates',
          },
          body: JSON.stringify({
            id: record.id,
            user_id: session.userId,
            idempotency_key: idempotencyKey,
            project_name: record.projectName,
            state: record.state,
            asset_class: record.assetClass,
            completed_year: record.completedYear,
            payload: record,
          }),
        });
      } catch {
        // Still persist in per-user vault so work is never lost
      }
    }

    await putOwned<OwnedPostMortem>(
      STORE_PM,
      { ...record, ownerId: session.userId, idempotencyKey },
      memPm,
    );
    return record;
  })();

  inFlightPmKeys.set(scopedKey, task);
  try {
    return await task;
  } finally {
    inFlightPmKeys.delete(scopedKey);
  }
}

export async function deleteUserPostMortem(
  session: FeasoUserSession,
  id: string,
): Promise<void> {
  const env = getSupabaseEnv();
  if (env && session.provider === 'supabase' && session.accessToken) {
    try {
      await fetch(
        `${env.url}/rest/v1/feasolab_post_mortems?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(session.userId)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: env.anonKey,
            Authorization: `Bearer ${session.accessToken}`,
          },
        },
      );
    } catch {
      // ignore offline
    }
  }
  await deleteOwned<OwnedPostMortem>(STORE_PM, id, session.userId, memPm);
}

export async function listUserSubmarketComps(
  session: FeasoUserSession,
): Promise<ComparableProject[]> {
  const env = getSupabaseEnv();
  if (env && session.provider === 'supabase' && session.accessToken) {
    try {
      const res = await fetch(
        `${env.url}/rest/v1/feasolab_submarket_comps?select=id,payload&user_id=eq.${encodeURIComponent(session.userId)}&order=created_at.desc`,
        {
          headers: {
            apikey: env.anonKey,
            Authorization: `Bearer ${session.accessToken}`,
          },
        },
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<{ id: string; payload: ComparableProject }>;
        return rows.map((r) => ({ ...r.payload, id: r.id, isUserAdded: true }));
      }
    } catch {
      // fall back locally
    }
  }
  const owned = await listOwned<OwnedComparable>(STORE_COMPS, session.userId, memComps);
  return owned.map(({ ownerId: _o, idempotencyKey: _k, ...rest }) => ({ ...rest, isUserAdded: true }));
}

export async function saveUserSubmarketCompIdempotent(
  session: FeasoUserSession,
  comp: Omit<ComparableProject, 'id' | 'isUserAdded'>,
  idempotencyKey: string,
): Promise<ComparableProject> {
  const name = comp.projectName.trim();
  if (name.length < 2 || !/[a-zA-Z0-9]/.test(name)) {
    throw new Error('Enter a valid comparable project name.');
  }
  if (comp.medianPriceAud <= 0 || comp.pricePerSqmNsaAud <= 0) {
    throw new Error('Comparable price and $/m² must be greater than $0.');
  }

  const scopedKey = `${session.userId}::${idempotencyKey}`;
  const inFlight = inFlightCompKeys.get(scopedKey);
  if (inFlight) return inFlight;

  const task = (async (): Promise<ComparableProject> => {
    const existingList = await listOwned<OwnedComparable>(STORE_COMPS, session.userId, memComps);
    const dup = existingList.find((r) => r.idempotencyKey === idempotencyKey);
    if (dup) {
      const { ownerId: _o, idempotencyKey: _k, ...clean } = dup;
      return { ...clean, isUserAdded: true };
    }

    const saved: ComparableProject = {
      ...comp,
      projectName: name,
      id: randomId('comp'),
      isUserAdded: true,
    };

    const env = getSupabaseEnv();
    if (env && session.provider === 'supabase' && session.accessToken) {
      try {
        await fetch(`${env.url}/rest/v1/feasolab_submarket_comps`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: env.anonKey,
            Authorization: `Bearer ${session.accessToken}`,
            Prefer: 'resolution=merge-duplicates',
          },
          body: JSON.stringify({
            id: saved.id,
            user_id: session.userId,
            idempotency_key: idempotencyKey,
            project_name: saved.projectName,
            state: saved.state,
            asset_class: saved.assetClass,
            payload: saved,
          }),
        });
      } catch {
        // persist locally regardless
      }
    }

    await putOwned<OwnedComparable>(
      STORE_COMPS,
      { ...saved, ownerId: session.userId, idempotencyKey },
      memComps,
    );
    return saved;
  })();

  inFlightCompKeys.set(scopedKey, task);
  try {
    return await task;
  } finally {
    inFlightCompKeys.delete(scopedKey);
  }
}

export async function deleteUserSubmarketComp(
  session: FeasoUserSession,
  id: string,
): Promise<void> {
  const env = getSupabaseEnv();
  if (env && session.provider === 'supabase' && session.accessToken) {
    try {
      await fetch(
        `${env.url}/rest/v1/feasolab_submarket_comps?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(session.userId)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: env.anonKey,
            Authorization: `Bearer ${session.accessToken}`,
          },
        },
      );
    } catch {
      // ignore offline
    }
  }
  await deleteOwned<OwnedComparable>(STORE_COMPS, id, session.userId, memComps);
}
