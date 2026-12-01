// 수집함 주인(PRD-F51 · PRD-NF9). 수집함은 주인 1명의 개인 자료라, 주인 계정만 읽고 쓴다.
// 계정 id는 서버 환경변수 OWNER_USER_ID로만 정한다. 없으면 아무도 주인이 아니다(portfolio-demo.ts와 달리 닫힌 쪽이 기본).
type Env = Record<string, string | undefined>;

export const OWNER_ONLY = "수집함은 주인 계정만 쓸 수 있어요.";

export function isOwner(userId: string | null | undefined, env: Env = process.env): boolean {
  const id = env.OWNER_USER_ID?.trim();
  if (!id || userId !== id) return false;
  // 체험 관리자는 누구나 들어오는 공용 계정이다. 설정 실수로 같은 id를 넣어도 수집함이 열리지 않게 한다.
  return env.PORTFOLIO_DEMO_ADMIN_ID?.trim() !== id;
}
