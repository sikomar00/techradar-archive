import { ImageResponse } from "next/og";
import { RADAR_DATA_URL } from "@/lib/domain/radar-icon";

// 안드로이드 "홈 화면에 추가" · 설치 아이콘(192 · 512px PNG, app/manifest.ts, ADR 0050). 탭 아이콘과 같은 그림을 빌드 때 PNG로(새 라이브러리 없음).
// 바탕을 꽉 채우고 레이더 원이 가운데 72% 안에 있어, 안드로이드가 모양을 잘라도(maskable) 그림이 잘리지 않는다.
const PWA_ICON_SIZES = [192, 512] as const;
export const dynamicParams = false;
export function generateStaticParams() {
  return PWA_ICON_SIZES.map((size) => ({ size: String(size) }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  const size = Number((await params).size);
  if (!(PWA_ICON_SIZES as readonly number[]).includes(size)) return new Response("Not found", { status: 404 });
  // eslint-disable-next-line @next/next/no-img-element
  return new ImageResponse(<img src={RADAR_DATA_URL} width={size} height={size} alt="" />, { width: size, height: size });
}
