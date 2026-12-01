import { ImageResponse } from "next/og";

// 아이폰 · 아이패드 "홈 화면에 추가" 아이콘(180px PNG). 탭 아이콘(app/icon.svg)과 같은 그림을 빌드 때 PNG로 만든다(새 라이브러리 없음, next/og).
// 홈 화면은 모서리를 알아서 둥글게 자르므로 바탕은 꽉 채운다.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

const RADAR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="#0b1020"/>
  <circle cx="32" cy="32" r="23" fill="none" stroke="#3de0c8" stroke-width="3"/>
  <circle cx="32" cy="32" r="13" fill="none" stroke="#3de0c8" stroke-width="2.5" opacity="0.55"/>
  <path d="M32 32 L32 9 A23 23 0 0 1 52.5 21.5 Z" fill="#3de0c8" opacity="0.35"/>
  <line x1="32" y1="32" x2="52.5" y2="21.5" stroke="#3de0c8" stroke-width="3" stroke-linecap="round"/>
  <circle cx="32" cy="32" r="3" fill="#3de0c8"/>
  <circle cx="22" cy="42" r="4" fill="#7fd4ff"/>
</svg>`;

export default function AppleIcon() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`data:image/svg+xml;base64,${Buffer.from(RADAR).toString("base64")}`} width={180} height={180} alt="" />,
    size,
  );
}
