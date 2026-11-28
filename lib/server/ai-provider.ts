// AI 어댑터 고르기. GEMINI_API_KEY가 있으면 Gemini, 없으면 원래의 Claude 어댑터를 쓴다.
// 팀 종료 뒤 Claude 키가 회수되어 포트폴리오 운영은 Gemini 무료 API로 돈다. 둘 다 없으면 null(만들지 못함)이다.
import type { AiClient } from "../ai/ai-client.ts";
import { createAnthropicClient } from "./anthropic-client.ts";
import { createGeminiClient } from "./gemini-client.ts";

type Env = Record<string, string | undefined>;

export function createAiClient(env: Env = process.env, fetchImpl: typeof fetch = fetch): AiClient | null {
  if (env.GEMINI_API_KEY?.trim()) return createGeminiClient(env, fetchImpl);
  return createAnthropicClient(env, fetchImpl);
}
