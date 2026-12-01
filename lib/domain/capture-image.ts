// 수집함 캡처 파일 확인(PRD-F52 · NF11 · ADR 0048). 보낸 쪽이 붙인 이름 · 형식은 믿지 않고 파일 앞부분(매직 바이트)으로 jpg · png · webp만 받는다.
// DB · 저장소를 모르는 순수 함수.
import type { AiImage } from "../ai/ai-client.ts";

/** 받는 캡처 한 장의 최대 크기. 화면은 올리기 전에 긴 변 1280px로 줄여 보통 수백 KB다(서버 동작 본문 한도 1MB 안) */
export const CAPTURE_MAX_BYTES = 1_000_000;
export const CAPTURE_MAX_SIDE = 1280;

const EXT: Record<AiImage["mimeType"], string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export function sniffImageType(bytes: Uint8Array): AiImage["mimeType"] | null {
  const at = (i: number, ...v: number[]) => v.every((b, k) => bytes[i + k] === b);
  if (bytes.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp"; // RIFF....WEBP
  return null;
}

export type CaptureCheck = { ok: true; mimeType: AiImage["mimeType"]; ext: string } | { ok: false; error: string };

export function checkCapture(bytes: Uint8Array): CaptureCheck {
  if (bytes.length === 0) return { ok: false, error: "빈 파일이에요." };
  if (bytes.length > CAPTURE_MAX_BYTES) return { ok: false, error: "사진이 너무 커요(1MB까지). 화면에서 올리면 알아서 줄여요." };
  const mimeType = sniffImageType(bytes);
  if (!mimeType) return { ok: false, error: "jpg · png · webp 사진만 올릴 수 있어요." };
  return { ok: true, mimeType, ext: EXT[mimeType] };
}

/** 줄일 크기: 긴 변이 max보다 크면 비율을 지켜 줄이고, 작으면 그대로(화면 · 시험이 같은 계산을 쓴다) */
export function fitWithin(width: number, height: number, max = CAPTURE_MAX_SIDE): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= max || long === 0) return { width, height };
  const k = max / long;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}
