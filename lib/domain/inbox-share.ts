// 폰 공유로 받기(PRD-F50 · F51, ADR 0050). 앱 설명서(app/manifest.ts) · 서비스 워커(public/sw.js) · 공유 화면(app/share)이 같은 값을 써야 해서 한곳에 둔다.
// public/sw.js는 묶음(빌드)을 거치지 않는 그냥 JS라 이 파일을 불러올 수 없다: 같은 값을 적고, lib/domain/inbox-share.test.ts가 둘이 같은지 본다.
import { readPastedLinks } from "./inbox-paste.ts";

/** 공유 대상이 보내는 주소(POST multipart). 서비스 워커가 가로채 브라우저에 두고 /share로 보낸다 */
export const SHARE_RECEIVE_PATH = "/share/receive";
/** 공유로 온 사진 칸 이름 */
export const SHARE_FILE_FIELD = "capture";
/** 받은 것을 저장할 때까지 두는 브라우저 저장소(IndexedDB) 이름 · 칸 · 판 */
export const SHARE_DB_NAME = "techradar-share";
export const SHARE_STORE = "pending";
export const SHARE_DB_VERSION = 1;
/** 한 번에 받는 사진 수 · 원본 한도(브라우저 메모리). 수집함 [캡처 사진 올리기]와 같다 */
export const SHARE_MAX_FILES = 10;
export const SHARE_MAX_FILE_BYTES = 20 * 1024 * 1024;
/** 메모 한 줄 길이(inbox_items.note 검사와 같다) */
export const NOTE_MAX = 200;

export type SharedLinks = { ok: true; urls: string[] } | { ok: false; noLinks: boolean; error: string };

/** 공유로 온 제목 · 글 · 주소에서 링크를 뽑는다. 앱마다 링크를 url 칸에 주기도, 글 안에 섞어 주기도 해서 셋을 모두 본다.
 *  링크가 없으면 noLinks(사진과 함께 온 설명 글이면 부르는 쪽이 무시한다) */
export function readSharedLinks(shared: { title?: string; text?: string; url?: string }): SharedLinks {
  const body = [shared.url, shared.text, shared.title].map((v) => (v ?? "").trim()).filter(Boolean).join("\n");
  if (!body) return { ok: false, noLinks: true, error: "받은 글이 없어요." };
  const r = readPastedLinks(body);
  if (r.ok) return { ok: true, urls: r.urls };
  const noLinks = !/https?:\/\//i.test(body);
  return { ok: false, noLinks, error: noLinks ? "공유한 글에 링크가 없어요. 링크나 캡처 사진을 공유해 주세요." : r.error };
}

/** 메모 한 줄: 줄바꿈은 띄어쓰기로, 앞뒤 공백을 지우고, 비면 null(메모 지우기). 길면 null이 아니라 오류로(잘라서 저장하지 않음) */
export function cleanNote(raw: string): { ok: true; note: string | null } | { ok: false; error: string } {
  const note = raw.replace(/\s+/g, " ").trim();
  if (note.length > NOTE_MAX) return { ok: false, error: `메모는 ${NOTE_MAX}자까지예요.` };
  return { ok: true, note: note || null };
}
