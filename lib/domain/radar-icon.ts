// 레이더 아이콘 그림(관측소 테마). 탭 아이콘(app/icon.svg)과 같은 그림을 PNG로 만들 때 쓴다:
// 아이폰 홈 화면(app/apple-icon.tsx 180px) · 안드로이드 설치(app/pwa-icon 192 · 512px, ADR 0050). 시험: lib/site-icon.test.ts
export const RADAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="#0b1020"/>
  <circle cx="32" cy="32" r="23" fill="none" stroke="#3de0c8" stroke-width="3"/>
  <circle cx="32" cy="32" r="13" fill="none" stroke="#3de0c8" stroke-width="2.5" opacity="0.55"/>
  <path d="M32 32 L32 9 A23 23 0 0 1 52.5 21.5 Z" fill="#3de0c8" opacity="0.35"/>
  <line x1="32" y1="32" x2="52.5" y2="21.5" stroke="#3de0c8" stroke-width="3" stroke-linecap="round"/>
  <circle cx="32" cy="32" r="3" fill="#3de0c8"/>
  <circle cx="22" cy="42" r="4" fill="#7fd4ff"/>
</svg>`;

/** 그림을 <img>에 바로 넣는 주소(next/og가 그린다) */
export const RADAR_DATA_URL = `data:image/svg+xml;base64,${Buffer.from(RADAR_SVG).toString("base64")}`;
