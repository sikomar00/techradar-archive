import type { MetadataRoute } from "next";
import { SHARE_FILE_FIELD, SHARE_RECEIVE_PATH } from "@/lib/domain/inbox-share";

// 앱 설명서(PWA, PRD-F50 · ADR 0050). 안드로이드 크롬에서 "홈 화면에 추가"하면 앱처럼 열리고, 갤러리 · 앱의 공유 목록에 TechRadar가 뜬다.
// 공유하면 브라우저가 SHARE_RECEIVE_PATH로 POST(사진 · 제목 · 글 · 주소)하고, 서비스 워커(public/sw.js)가 받아 /share로 보낸다.
// 설명서는 누구나 읽지만 공유 받기는 주인만 된다(/share가 주인 확인, PRD-F51).
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "TechRadar",
    short_name: "TechRadar",
    description: "AI 개발 도구 지도와 내 수집함",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0b1020",
    theme_color: "#0b1020",
    icons: [
      { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    share_target: {
      action: SHARE_RECEIVE_PATH,
      method: "POST",
      enctype: "multipart/form-data",
      // 안드로이드는 여기 적은 형식마다 공유 목록 조건을 만든다: 사진 형식만 적으면 링크(글, text/plain) 공유에는 TechRadar가 뜨지 않는다(12-02 사용자 보고).
      // 글은 보통 text 칸으로 오고, 파일로 오면 서비스 워커가 글로 읽는다.
      // accept에는 형식(MIME)만 적는다: 확장자(".txt")를 넣었더니 삼성 인터넷에서 웹 앱 설치가 안 됐다(12-02 사용자 보고, 안드로이드 공유 조건은 형식으로만 만든다)
      params: { title: "title", text: "text", url: "url", files: [{ name: SHARE_FILE_FIELD, accept: ["image/jpeg", "image/png", "image/webp", "text/plain"] }] },
    },
  };
}
