import type { Feature } from 'geojson';
import type { InegiExternalVectorFormat } from '../types/mexicoVegetation';

const DB_NAME = 'geocover_inegi_external_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'vector_entries';
const DEFAULT_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MAX_CACHE_BYTES = 45 * 1024 * 1024; // 45 MB soft quota

export interface ExternalVectorCacheRecord {
  key: string;
  url: string;
  format: InegiExternalVectorFormat;
  bboxKey: string;
  etag: string | null;
  lastModified: string | null;
  cachedAt: number;
  expiresAt: number;
  approxBytes: number;
  crsDetected: string | null;
  prjText?: string;
  spatialIndexDetected: boolean | null;
  usedRangeQuery: boolean;
  features: Feature[];
}

export interface ExternalVectorCacheStats {
  entryCount: number;
  approxBytes: number;
  storageMode: 'indexeddb' | 'memory';
}

const memoryFallbackStore = new Map<string, ExternalVectorCacheRecord>();

function hasIndexedDb(): boolean {
  return (
    typeof indexedDB !== 'undefined' &&
    indexedDB !== null &&
    typeof indexedDB.open === 'function'
  );
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('No se pudo abrir IndexedDB.'));
  });
}

export function buildExternalCacheKey(params: {
  url: string;
  format: InegiExternalVectorFormat;
  bbox?: [number, number, number, number] | null;
}): { key: string; bboxKey: string } {
  const normalizedUrl = params.url.trim();
  const bboxKey =
    params.format === 'fgb' && params.bbox
      ? params.bbox.map((v) => v.toFixed(4)).join(',')
      : 'full';
  return {
    key: `${params.format}::${normalizedUrl}::${bboxKey}`,
    bboxKey,
  };
}

function estimateFeaturesBytes(features: Feature[]): number {
  try {
    return JSON.stringify(features).length * 2;
  } catch {
    return features.length * 1024;
  }
}

function isRecordValid(
  rec: ExternalVectorCacheRecord,
  validators?: { etag?: string | null; lastModified?: string | null }
): boolean {
  if (!rec || Date.now() > rec.expiresAt) return false;
  if (validators?.etag && rec.etag && validators.etag !== rec.etag) {
    return false;
  }
  if (
    validators?.lastModified &&
    rec.lastModified &&
    validators.lastModified !== rec.lastModified
  ) {
    return false;
  }
  return Array.isArray(rec.features) && rec.features.length > 0;
}

export async function getCachedExternalFeatures(
  key: string,
  validators?: { etag?: string | null; lastModified?: string | null }
): Promise<ExternalVectorCacheRecord | null> {
  if (!hasIndexedDb()) {
    const mem = memoryFallbackStore.get(key);
    if (!mem) return null;
    if (!isRecordValid(mem, validators)) {
      memoryFallbackStore.delete(key);
      return null;
    }
    return mem;
  }

  try {
    const db = await openCacheDb();
    const record = await new Promise<ExternalVectorCacheRecord | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () =>
          resolve(req.result as ExternalVectorCacheRecord | undefined);
        req.onerror = () => reject(req.error);
      }
    );
    db.close();

    if (!record) return null;
    if (!isRecordValid(record, validators)) {
      await deleteCachedExternalEntry(key);
      return null;
    }
    return record;
  } catch {
    const mem = memoryFallbackStore.get(key);
    return mem && isRecordValid(mem, validators) ? mem : null;
  }
}

async function deleteCachedExternalEntry(key: string): Promise<void> {
  memoryFallbackStore.delete(key);
  if (!hasIndexedDb()) return;
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore cleanup error
  }
}

async function listAllCacheRecords(): Promise<ExternalVectorCacheRecord[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryFallbackStore.values());
  }
  try {
    const db = await openCacheDb();
    const items = await new Promise<ExternalVectorCacheRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () =>
        resolve((req.result as ExternalVectorCacheRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items;
  } catch {
    return Array.from(memoryFallbackStore.values());
  }
}

export async function setCachedExternalFeatures(params: {
  key: string;
  url: string;
  format: InegiExternalVectorFormat;
  bboxKey: string;
  etag: string | null;
  lastModified: string | null;
  crsDetected: string | null;
  prjText?: string;
  spatialIndexDetected: boolean | null;
  usedRangeQuery: boolean;
  features: Feature[];
  ttlMs?: number;
}): Promise<boolean> {
  const approxBytes = estimateFeaturesBytes(params.features);
  if (approxBytes > MAX_CACHE_BYTES) {
    return false;
  }

  const now = Date.now();
  const record: ExternalVectorCacheRecord = {
    key: params.key,
    url: params.url,
    format: params.format,
    bboxKey: params.bboxKey,
    etag: params.etag,
    lastModified: params.lastModified,
    cachedAt: now,
    expiresAt: now + (params.ttlMs ?? DEFAULT_TTL_MS),
    approxBytes,
    crsDetected: params.crsDetected,
    prjText: params.prjText,
    spatialIndexDetected: params.spatialIndexDetected,
    usedRangeQuery: params.usedRangeQuery,
    features: params.features,
  };

  if (!hasIndexedDb()) {
    // Enforce soft LRU budget in memory store as well
    memoryFallbackStore.set(record.key, record);
    let total = 0;
    const sorted = Array.from(memoryFallbackStore.values()).sort(
      (a, b) => a.cachedAt - b.cachedAt
    );
    for (const item of sorted) total += item.approxBytes;
    for (const item of sorted) {
      if (total <= MAX_CACHE_BYTES) break;
      if (item.key === record.key) continue;
      memoryFallbackStore.delete(item.key);
      total -= item.approxBytes;
    }
    return true;
  }

  try {
    const existing = await listAllCacheRecords();
    const sorted = existing
      .filter((r) => r.key !== record.key)
      .sort((a, b) => a.cachedAt - b.cachedAt);

    let totalBytes =
      sorted.reduce((sum, item) => sum + item.approxBytes, 0) + approxBytes;
    const keysToEvict: string[] = [];
    for (const item of sorted) {
      if (totalBytes <= MAX_CACHE_BYTES && Date.now() <= item.expiresAt) break;
      keysToEvict.push(item.key);
      totalBytes -= item.approxBytes;
    }

    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const oldKey of keysToEvict) {
        store.delete(oldKey);
      }
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    memoryFallbackStore.set(record.key, record);
    return true;
  }
}

export async function getExternalCacheStats(): Promise<ExternalVectorCacheStats> {
  const items = await listAllCacheRecords();
  const validItems = items.filter((r) => Date.now() <= r.expiresAt);
  return {
    entryCount: validItems.length,
    approxBytes: validItems.reduce((sum, item) => sum + item.approxBytes, 0),
    storageMode: hasIndexedDb() ? 'indexeddb' : 'memory',
  };
}

export async function clearExternalVectorCache(): Promise<void> {
  memoryFallbackStore.clear();
  if (!hasIndexedDb()) return;
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore error
  }
}
