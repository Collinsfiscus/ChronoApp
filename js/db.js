/**
 * db.js — thin IndexedDB wrapper.
 *
 * Two stores:
 *   records : app state documents (keyed by name, e.g. "state")
 *   photos  : image Blobs keyed by generated id
 *
 * Photos live in their own store so the state document stays small and fast
 * to read/write on every mutation, while images (which can be megabytes) are
 * fetched lazily and only when a card or detail view actually needs them.
 */

const DB_NAME = 'chronoapp';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }

    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (!db.objectStoreNames.contains('records')) {
        db.createObjectStore('records');
      }
      if (!db.objectStoreNames.contains('photos')) {
        db.createObjectStore('photos');
      }
      void event;
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };

    req.onerror = () => reject(req.error || new Error('Could not open database.'));
    req.onblocked = () => reject(new Error('Database upgrade blocked by another open tab.'));
  });

  return dbPromise;
}

function tx(storeName, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const store = transaction.objectStore(storeName);
        let result;
        try {
          result = fn(store);
        } catch (err) {
          transaction.abort();
          reject(err);
          return;
        }
        transaction.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error || new Error('Transaction aborted.'));
      })
  );
}

export const db = {
  /** Read a named record; returns undefined when absent. */
  async get(name) {
    return tx('records', 'readonly', (store) => store.get(name));
  },

  /** Write a named record. */
  async set(name, value) {
    return tx('records', 'readwrite', (store) => store.put(value, name));
  },

  /** Store a photo Blob and return its key. */
  async putPhoto(id, blob) {
    await tx('photos', 'readwrite', (store) => store.put(blob, id));
    return id;
  },

  /** Read a photo Blob; returns undefined when absent. */
  async getPhoto(id) {
    return tx('photos', 'readonly', (store) => store.get(id));
  },

  /** Delete a photo Blob. */
  async deletePhoto(id) {
    return tx('photos', 'readwrite', (store) => store.delete(id));
  },

  /** All photo keys, for export and orphan cleanup. */
  async photoKeys() {
    return tx('photos', 'readonly', (store) => store.getAllKeys());
  },

  /** Wipe everything. Used by "delete all my data". */
  async clearAll() {
    await tx('records', 'readwrite', (store) => store.clear());
    await tx('photos', 'readwrite', (store) => store.clear());
  },

  /** Rough storage usage, where the browser reports it. */
  async usage() {
    if (!navigator.storage || !navigator.storage.estimate) return null;
    try {
      const { usage, quota } = await navigator.storage.estimate();
      return { usage: usage || 0, quota: quota || 0 };
    } catch {
      return null;
    }
  },
};

/**
 * Ask the browser to keep this data out of automatic eviction.
 * Best-effort: resolves false where unsupported or declined.
 */
export async function requestPersistence() {
  if (!navigator.storage || !navigator.storage.persist) return false;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
