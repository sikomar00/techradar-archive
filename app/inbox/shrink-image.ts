// 캡처 사진 줄이기(PRD-NF11, ADR 0048): 폰 캡처는 수 MB라 서버 동작 본문 한도(1MB)를 넘는다 → 브라우저에서 긴 변 1280px JPEG로 줄인다(새 라이브러리 없음).
// 다시 그리면 사진 속 위치 정보(EXIF)도 빠진다. 서버는 받은 파일을 다시 확인한다(checkCapture). 수집함 [캡처 사진 올리기]와 공유 화면(app/share)이 함께 쓴다.
import { CAPTURE_MAX_BYTES, fitWithin } from "@/lib/domain/capture-image";

export const MAX_INPUT_BYTES = 20 * 1024 * 1024; // 줄이기 전 원본 한도(브라우저 메모리)
const TARGET_BYTES = 900_000; // 이보다 크면 화질을 낮춰 다시 만든다(서버 한도 1MB 안쪽 여유)
const QUALITIES = [0.85, 0.7, 0.55, 0.4];

/** 줄인 JPEG를 서버 동작에 보낼 모양(파일 칸 capture)으로 */
export function captureForm(blob: Blob): FormData {
  const form = new FormData();
  form.append("capture", new File([blob], "capture.jpg", { type: "image/jpeg" }));
  return form;
}

export async function shrink(file: Blob): Promise<Blob> {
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
