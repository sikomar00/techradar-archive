// TechRadar 서비스 워커: 폰 공유로 받기만 한다(PRD-F50 · F51, ADR 0050).
// 홈 화면에 추가한 TechRadar로 사진 · 링크를 공유하면 브라우저가 SHARE_RECEIVE_PATH로 POST한다. 그 요청만 가로채
// 받은 것을 이 브라우저의 저장소(IndexedDB)에 두고 /share 화면으로 보낸다. 서버로는 보내지 않는다:
// /share 화면이 로그인 · 주인 확인 뒤 사진을 줄여(ADR 0048) 지금의 서버 동작으로 저장하고, 저장에 성공한 것만 여기서 지운다(불변 4 · 5).
// 그래서 로그인이 풀려 있어도 공유한 것을 잃지 않고, 폰 캡처(수 MB)가 서버 본문 한도(1MB)에 걸리지 않는다.
// 다른 요청은 건드리지 않고 캐시도 하지 않는다(개인 화면이 기기에 남지 않게). 값은 lib/domain/inbox-share.ts와 같아야 한다(시험이 본다).
const SHARE_RECEIVE_PATH = "/share/receive";
const SHARE_FILE_FIELD = "capture";
const SHARE_DB_NAME = "techradar-share";
const SHARE_STORE = "pending";
const SHARE_DB_VERSION = 1;
const SHARE_MAX_FILES = 10;
const SHARE_MAX_FILE_BYTES = 20 * 1024 * 1024;
const TEXT_MAX = 5000; // 제목 · 글 · 주소 칸 하나의 길이
const TEXT_FILE_MAX_BYTES = 100 * 1024; // 글이 파일(.txt)로 올 때 읽는 한도

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "POST") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname !== SHARE_RECEIVE_PATH) return;
  event.respondWith(receive(request));
});

function openDb() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(SHARE_DB_NAME, SHARE_DB_VERSION);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(SHARE_STORE)) open.result.createObjectStore(SHARE_STORE, { keyPath: "id", autoIncrement: true });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function save(entry) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SHARE_STORE, "readwrite");
      tx.objectStore(SHARE_STORE).add(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function to(path) {
  return Response.redirect(new URL(path, self.location.origin).href, 303);
}

async function receive(request) {
  try {
    const form = await request.formData();
    const text = (name) => {
      const v = form.get(name);
      return typeof v === "string" ? v.slice(0, TEXT_MAX) : "";
    };
    const parts = form.getAll(SHARE_FILE_FIELD).filter((f) => typeof f === "object" && f !== null && f.size > 0);
    // 링크 공유가 글 파일(text/plain · .txt)로 오기도 한다: 사진이 아니라 글로 읽어 글 칸에 붙인다
    const isText = (f) => f.type === "text/plain" || /\.txt$/i.test(f.name || "");
    let shared = text("text");
    let tooBigText = 0; // 너무 큰 글 파일은 읽지 않고 받지 않은 수에 센다(조용히 사라지지 않게)
    for (const f of parts.filter(isText)) {
      if (f.size <= TEXT_FILE_MAX_BYTES) shared = `${shared}\n${await f.text()}`.trim().slice(0, TEXT_MAX);
      else tooBigText++;
    }
    const all = parts.filter((f) => !isText(f));
    const files = all.filter((f) => f.size <= SHARE_MAX_FILE_BYTES).slice(0, SHARE_MAX_FILES);
    const entry = { at: Date.now(), title: text("title"), text: shared, url: text("url"), files, dropped: all.length - files.length + tooBigText };
    if (!entry.title.trim() && !entry.text.trim() && !entry.url.trim() && files.length === 0) return to(entry.dropped > 0 ? "/share?error=too-big" : "/share?error=empty");
    await save(entry);
    return to("/share");
  } catch (e) {
    return to("/share?error=receive");
  }
}
