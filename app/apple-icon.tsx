import { ImageResponse } from "next/og";
import { RADAR_DATA_URL } from "@/lib/domain/radar-icon";

// 아이폰 · 아이패드 "홈 화면에 추가" 아이콘(180px PNG). 탭 아이콘(app/icon.svg)과 같은 그림을 빌드 때 PNG로 만든다(새 라이브러리 없음, next/og).
// 홈 화면은 모서리를 알아서 둥글게 자르므로 바탕은 꽉 채운다.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={RADAR_DATA_URL} width={180} height={180} alt="" />,
    size,
  );
}
