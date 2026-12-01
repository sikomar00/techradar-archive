// Gemini(Google generateContent API)를 부르는 어댑터. 팀 종료 뒤 Claude 키가 회수되어 포트폴리오 운영용으로 더했다.
// anthropic-client.ts와 같은 규칙을 따른다: 글을 주고 글을 받는 일만 하고, 도구는 넘기지 않는다(SPEC-9).
// 키(GEMINI_API_KEY)는 서버 환경변수에서만 읽고 요청 머리글에만 쓴다. 주소·본문·오류 문구에 넣지 않는다(PRD-NF2).
// 상대 경로 import·파라미터 프로퍼티 없음: `@/` 별칭이나 그 문법이 있으면 node --test가 불러오지 못한다.
import type { AiClient } from "../ai/ai-client.ts";
import { maskSecrets } from "../domain/redact.ts";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODEL = "gemini-3.5-flash-lite"; // 무료 등급 안정판, 기본 생각 수준이 minimal이라 JSON 답이 잘 잘리지 않는다
const MAX_TOKENS = 2048;
const MAX_TOKENS_CEILING = 8192;
const TIMEOUT_MS = 30_000;
const LONG_TIMEOUT_MS = 120_000;
// 예전 키(AIza…)는 영숫자·_·-만, 새 형식 키(AQ.…)는 점(.)도 들어간다. 공백·따옴표·= 같은 붙여넣기 실수만 거른다.
const KEY_SHAPE = /^[A-Za-z0-9._-]{20,255}$/;
const MODEL_SHAPE = /^[A-Za-z0-9._-]{3,100}$/;
const MAX_ERROR_CHARS = 200;
const MAX_RAW_ERROR_CHARS = 2000;

type Env = Record<string, string | undefined>;

/** 키가 없거나 모양이 이상하면 null: 호출하지 않고 "만들지 못함(not_configured)"으로 남긴다 */
export function createGeminiClient(env: Env = process.env, fetchImpl: typeof fetch = fetch): AiClient | null {
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  if (!KEY_SHAPE.test(key)) {
    console.warn("GEMINI_API_KEY의 모양이 이상해 Gemini를 부르지 않았어요(공백·줄바꿈·따옴표가 섞였는지 확인, 값은 기록하지 않음)");
    return null;
  }
  const requested = env.GEMINI_MODEL?.trim();
  if (requested && !MODEL_SHAPE.test(requested)) console.warn("GEMINI_MODEL의 모양이 이상해 기본 모델을 써요");
  const model = requested && MODEL_SHAPE.test(requested) ? requested : DEFAULT_MODEL;
  const scrub = (text: string) => maskSecrets(text.split(key).join("[가림]"));
  return {
    async complete({ system, user, maxTokens, timeoutMs, image }) {
      let raw: string;
      let res: Response;
      const maxOutputTokens = maxTokens && maxTokens > 0 ? Math.min(maxTokens, MAX_TOKENS_CEILING) : MAX_TOKENS;
      try {
        res = await fetchImpl(`${API_BASE}/${model}:generateContent`, {
          method: "POST",
          cache: "no-store",
          headers: { "x-goog-api-key": key, "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            // 사진은 글보다 앞에(Gemini 권장 순서). 사진 바이트는 오류 문구에 넣지 않는다
            contents: [{ role: "user", parts: image ? [{ inlineData: { mimeType: image.mimeType, data: image.base64 } }, { text: user }] : [{ text: user }] }],
            generationConfig: { maxOutputTokens },
          }),
          signal: AbortSignal.timeout(timeoutMs ?? (maxTokens && maxTokens > MAX_TOKENS ? LONG_TIMEOUT_MS : TIMEOUT_MS)),
        });
        raw = await res.text();
      } catch (error) {
        throw new Error(`Gemini를 부르지 못했어요: ${scrub(error instanceof Error ? error.message : String(error))}`);
      }
      if (!res.ok) throw new Error(`Gemini 응답 ${res.status}: ${scrub(describeError(raw)).slice(0, MAX_ERROR_CHARS)}`);
      return readAnswer(raw);
    },
  };
}

/** 오류 본문은 {error:{code,status,message}} 모양이 보통이다. 아니면 앞부분만 */
function describeError(raw: string): string {
  try {
    const error = (JSON.parse(raw) as { error?: { status?: unknown; message?: unknown } }).error;
    if (error && (typeof error.status === "string" || typeof error.message === "string")) return `${String(error.status ?? "")} ${String(error.message ?? "")}`.trim();
  } catch {
    // JSON이 아니면 아래에서 본문 앞부분을 쓴다
  }
  return raw.slice(0, MAX_RAW_ERROR_CHARS);
}

type Part = { text?: unknown; thought?: unknown };
type Body = {
  candidates?: { content?: { parts?: Part[] }; finishReason?: unknown }[];
  promptFeedback?: { blockReason?: unknown };
  usageMetadata?: { promptTokenCount?: unknown; candidatesTokenCount?: unknown; thoughtsTokenCount?: unknown };
};

function readAnswer(raw: string): { text: string; tokensIn?: number; tokensOut?: number } {
  let body: Body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error("Gemini 답을 해석하지 못했어요(JSON이 아님)");
  }
  const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  if (typeof body?.promptFeedback?.blockReason === "string") throw new Error(`Gemini가 요청을 막았어요(${body.promptFeedback.blockReason})`);
  const candidate = Array.isArray(body?.candidates) ? body.candidates[0] : undefined;
  const thoughts = count(body.usageMetadata?.thoughtsTokenCount) ?? 0;
  const out = count(body.usageMetadata?.candidatesTokenCount);
  const tokensOut = out === undefined ? undefined : out + thoughts; // 생각 토큰도 출력 한도와 비용에 들어간다
  if (candidate?.finishReason === "MAX_TOKENS") throw new Error(`Gemini 답이 길이 한도에서 잘렸어요(출력 ${tokensOut ?? "?"}토큰)`);
  const parts = Array.isArray(candidate?.content?.parts) ? (candidate.content.parts as Part[]) : [];
  const text = parts.map((p) => (p?.thought !== true && typeof p?.text === "string" ? p.text : "")).join("");
  if (text.trim() === "") {
    const reason = typeof candidate?.finishReason === "string" ? `(${candidate.finishReason})` : "";
    throw new Error(`Gemini에서 글 답이 없어요${reason}`);
  }
  return { text, tokensIn: count(body.usageMetadata?.promptTokenCount), tokensOut };
}
