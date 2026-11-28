// 포트폴리오 체험용 공용 관리자 계정. 누구나 "관리자로 둘러보기"로 들어오므로, 화면은 다 보여 주되
// 운영 데이터·권한·수집을 바꾸는 관리자 동작(권한 지정·회수, 지금 실행, 시뮬레이터, 시연 스위치, 분류·신고 처리, 평가 실행)은 막는다.
// 계정 id는 서버 환경변수 PORTFOLIO_DEMO_ADMIN_ID로만 정한다(없으면 아무도 막지 않음: 팀 운영 때와 같다).
type Env = Record<string, string | undefined>;

export const PORTFOLIO_DEMO_BLOCKED = "체험 관리자 계정에서는 이 동작을 막아 두었어요. 화면은 그대로 둘러볼 수 있어요.";

export function isPortfolioDemoAdmin(userId: string | null | undefined, env: Env = process.env): boolean {
  const id = env.PORTFOLIO_DEMO_ADMIN_ID?.trim();
  return Boolean(id) && userId === id;
}
