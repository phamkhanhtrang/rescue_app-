/**
 * In-memory copy of the last list responses, so a revisited page can show data
 * immediately while it refetches. It never replaces a request: pages always revalidate.
 */
const MAX_AGE_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 40;

const entries = new Map<string, { data: any; savedAt: number }>();
let generation = 0;

export const cacheGeneration = () => generation;

export function peekResponse(key: string): any | undefined {
  const entry = entries.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.savedAt > MAX_AGE_MS) {
    entries.delete(key);
    return undefined;
  }
  return entry.data;
}

/** Ignores responses whose request started before the last clear (logout or a write). */
export function saveResponse(key: string, data: any, startedIn: number) {
  if (startedIn !== generation) return;
  entries.delete(key);
  entries.set(key, { data, savedAt: Date.now() });
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
}

export function clearResponses() {
  generation += 1;
  entries.clear();
}

const SEEN_URL = /\/([0-9a-f-]{36})\/seen\/$/i;

/** Call after any non-GET request: "seen" is patched in place, everything else drops the cache. */
export function applyWrite(url = "") {
  const seenId = SEEN_URL.exec(url)?.[1];
  if (!seenId) {
    clearResponses();
    return;
  }
  for (const entry of entries.values()) {
    const rows = entry.data?.results;
    if (!Array.isArray(rows)) continue;
    entry.data = {
      ...entry.data,
      results: rows.map((row: any) => (row.id === seenId ? { ...row, is_seen_by_admin: true } : row)),
    };
  }
}
