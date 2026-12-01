import { NextResponse, type NextRequest } from "next/server";

// 공유 대상 주소(ADR 0050). 보통은 서비스 워커(public/sw.js)가 가로채 서버까지 오지 않는다.
// 여기까지 왔다면 이 폰에 서비스 워커가 아직 없다(수집함을 한 번도 열지 않음): 받은 것을 서버에 두지 않고 준비 방법만 알린다.
// 본문은 읽지 않는다(사진은 수 MB라 서버 동작 한도를 넘고, 로그인 · 주인 확인 전에 개인 자료를 서버에 두지 않게).
export function POST(request: NextRequest) {
  return NextResponse.redirect(new URL("/share?error=no-worker", request.url), 303);
}

export function GET(request: NextRequest) {
  return NextResponse.redirect(new URL("/share", request.url), 303);
}
