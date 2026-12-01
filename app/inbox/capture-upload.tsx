"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CAPTURE_MAX_BYTES, fitWithin } from "@/lib/domain/capture-image";
import { uploadCaptureAction } from "./actions";

// 캡처 올리기(PRD-F52, ADR 0048). 폰 캡처는 수 MB라 서버 동작 본문 한도(1MB)를 넘는다 → 브라우저에서 긴 변 1280px JPEG로 줄여 한 장씩 보낸다(새 라이브러리 없음).
// 줄이면 사진 속 위치 정보(EXIF)도 빠진다. 서버는 받은 파일을 다시 확인한다(checkCapture).
const MAX_FILES = 10; // 한 번에 고를 수 있는 장수
const MAX_INPUT_BYTES = 20 * 1024 * 1024; // 줄이기 전 원본 한도(브라우저 메모리)
const TARGET_BYTES = 900_000; // 이보다 크면 화질을 낮춰 다시 만든다(서버 한도 1MB 안쪽 여유)
const QUALITIES = [0.85, 0.7, 0.55, 0.4];

async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file); // 사진 회전(EXIF)은 브라우저가 맞춰 그린다
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.fillStyle = "#ffffff"; // 투명한 PNG가 JPEG에서 까맣게 되지 않게
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    let last: Blob | null = null;
    for (const q of QUALITIES) {
      last = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", q));
      if (last && last.size <= TARGET_BYTES) return last;
    }
    if (last && last.size <= CAPTURE_MAX_BYTES) return last;
    throw new Error("too_big");
  } finally {
    bitmap.close();
  }
}

export function CaptureUpload() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: string | null; errors: string[] } | null>(null);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = ""; // 같은 파일을 다시 골라도 바뀜이 일어나게
    if (files.length === 0) return;
    const errors: string[] = [];
    if (files.length > MAX_FILES) errors.push(`한 번에 ${MAX_FILES}장까지 올려요. 앞의 ${MAX_FILES}장만 올렸어요.`);
    let added = 0, already = 0;
    const picked = files.slice(0, MAX_FILES);
    for (const [i, file] of picked.entries()) {
      setBusy(`사진 올리는 중… ${i + 1} / ${picked.length}`);
      const label = file.name || `${i + 1}번째 사진`;
      if (file.size > MAX_INPUT_BYTES) { errors.push(`${label}: 20MB가 넘는 사진은 올리지 않았어요.`); continue; }
      let blob: Blob;
      try { blob = await shrink(file); } catch { errors.push(`${label}: 이 브라우저에서 사진을 읽지 못했어요(jpg · png · webp 캡처를 골라 주세요).`); continue; }
      const form = new FormData();
      form.append("capture", new File([blob], "capture.jpg", { type: "image/jpeg" }));
      try {
        const r = await uploadCaptureAction(form);
        if (!r.ok) errors.push(`${label}: ${r.error}`);
        else if (r.added) added++;
        else already++;
      } catch {
        errors.push(`${label}: 서버에 닿지 못했어요. 잠시 뒤에 다시 올려 주세요.`);
      }
    }
    setBusy(null);
    const ok = added + already > 0 ? [`${added}장을 넣었어요.`, already > 0 ? `이미 있는 사진 ${already}장은 한 번만 두었어요.` : ""].join(" ").trim() : null;
    setResult({ ok, errors });
    router.refresh(); // 새 카드가 보이고, "정리 전" 수가 늘어 정리가 이어서 돈다
  }

  return (
    <div className="inbox-capture">
      {/* 파일 칸은 숨기고 라벨을 버튼처럼 보인다. 칸이 라벨 앞에 있어야 키보드 초점 테두리를 라벨에 그린다(inbox.css) */}
      <input id="inbox-capture" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={onPick} disabled={busy !== null} className="sr-only" />
      <label htmlFor="inbox-capture" className="btn" aria-disabled={busy !== null || undefined}>캡처 사진 올리기</label>
      <span className="muted">릴스 · DM 화면 캡처를 골라 주세요(한 번에 {MAX_FILES}장까지). 사진은 나만 볼 수 있게 보관해요.</span>
      {busy ? <div className="notice" role="status" aria-live="polite">{busy}</div> : null}
      {result?.ok ? <div className="notice notice-ok" role="status"><strong>{result.ok}</strong></div> : null}
      {result && result.errors.length > 0 ? (
        <div className="notice notice-error" role="alert"><ul>{result.errors.map((m, i) => <li key={i}>{m}</li>)}</ul></div>
      ) : null}
    </div>
  );
}
