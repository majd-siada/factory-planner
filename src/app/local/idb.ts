// IndexedDB helpers shared by the page and the worker (a worker can open IndexedDB itself, so the
// parsed sheets never have to be copied through the main thread).
export interface StoredSheet { name: string; rows: unknown[][] }
export interface StoredWorkbook { name: string; size: number; sheets: StoredSheet[] }

const DB = "planner-session";
const STORE = "workbooks";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("files")) db.createObjectStore("files"); // left over from the earlier version
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveWorkbook(wb: StoredWorkbook): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => { const tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).put(wb, "current"); tx.objectStore(STORE).put({ name: wb.name, size: wb.size }, "meta"); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
  db.close();
}

export async function loadWorkbook(): Promise<StoredWorkbook | null> {
  try {
    const db = await open();
    const v = await new Promise<StoredWorkbook | null>((resolve) => { const r = db.transaction(STORE).objectStore(STORE).get("current"); r.onsuccess = () => resolve((r.result as StoredWorkbook | undefined) ?? null); r.onerror = () => resolve(null); });
    db.close();
    return v;
  } catch { return null; }
}

/** Only the name and size: cheap, the sheets are not read. */
export async function workbookInfo(): Promise<{ name: string; size: number } | null> {
  try {
    const db = await open();
    const v = await new Promise<{ name: string; size: number } | null>((resolve) => { const r = db.transaction(STORE).objectStore(STORE).get("meta"); r.onsuccess = () => resolve((r.result as { name: string; size: number } | undefined) ?? null); r.onerror = () => resolve(null); });
    db.close();
    return v;
  } catch { return null; }
}
