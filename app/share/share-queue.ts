// 서비스 워커(public/sw.js)가 공유 받은 것을 둔 브라우저 저장소(IndexedDB)를 공유 화면에서 읽고 지운다(ADR 0050).
// 저장에 성공한 것만 지우고, 일부만 실패하면 남은 것만 다시 넣어 다음에 화면을 열 때 이어서 저장한다(불변 4).
import { SHARE_DB_NAME, SHARE_DB_VERSION, SHARE_STORE } from "@/lib/domain/inbox-share";

export type SharedEntry = { id: number; at: number; title: string; text: string; url: string; files: Blob[]; dropped: number };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(SHARE_DB_NAME, SHARE_DB_VERSION);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(SHARE_STORE)) open.result.createObjectStore(SHARE_STORE, { keyPath: "id", autoIncrement: true });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(SHARE_STORE, mode);
      const req = work(tx.objectStore(SHARE_STORE));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** 받은 순서대로 */
export async function readShared(): Promise<SharedEntry[]> {
  const rows = (await run<SharedEntry[]>("readonly", (s) => s.getAll() as IDBRequest<SharedEntry[]>)) ?? [];
  return rows.map((r) => ({ ...r, files: Array.isArray(r.files) ? r.files : [], dropped: r.dropped ?? 0 })).sort((a, b) => a.at - b.at);
}

export async function removeShared(id: number): Promise<void> {
  await run("readwrite", (s) => { s.delete(id); });
}

/** 일부만 저장했을 때 남은 것만 남긴다 */
export async function keepShared(entry: SharedEntry): Promise<void> {
  await run("readwrite", (s) => { s.put(entry); });
}
