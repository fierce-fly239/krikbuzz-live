import { config } from "../config.js";

export interface LlmTask {
  system: string;
  prompt: string;
  maxTokens: number;
  timeoutMs: number;
  /** Commentary and summaries. Kept off the quota that fans' chat and questions use. */
  background?: boolean;
}

export interface Provider { name: string; generate(task: LlmTask, signal: AbortSignal): Promise<string> }

export class ProviderError extends Error {
  constructor(message: string, public retryAfterMs = 10_000) {
    super(message);
  }
}

async function post(url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<any> {
  const res = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal,
  });
  if (res.ok) return res.json();
  const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 200);
  const waitMs = Number(res.headers.get("retry-after")) * 1000 || (res.status === 429 ? 60_000 : undefined);
  throw new ProviderError(`HTTP ${res.status} ${detail}`, waitMs);
}

export function gemini(apiKey: string, model = "gemini-3.5-flash-lite"): Provider {
  return {
    name: "gemini",
    async generate(task, signal) {
      const data = await post(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { "x-goog-api-key": apiKey },
        {
          systemInstruction: { parts: [{ text: task.system }] },
          contents: [{ role: "user", parts: [{ text: task.prompt }] }],
          generationConfig: { maxOutputTokens: task.maxTokens, thinkingConfig: { thinkingLevel: "minimal" } },
        },
        signal,
      );
      const candidate = data.candidates?.[0];
      if (candidate?.finishReason !== "STOP") throw new ProviderError(`stopped: ${candidate?.finishReason ?? data.promptFeedback?.blockReason}`, 0);
      return (candidate.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("");
    },
  };
}

export function groq(apiKey: string): Provider {
  return {
    name: "groq",
    async generate(task, signal) {
      const data = await post(
        "https://api.groq.com/openai/v1/chat/completions",
        { Authorization: `Bearer ${apiKey}` },
        {
          // Groq counts its small free quota per model, so background work can't use up the fans' share.
          model: task.background ? "openai/gpt-oss-20b" : "openai/gpt-oss-120b",
          messages: [{ role: "system", content: task.system }, { role: "user", content: task.prompt }],
          // These models always reason a little, and that counts towards the limit.
          max_completion_tokens: task.maxTokens + 600,
          reasoning_effort: "low",
          include_reasoning: false,
        },
        signal,
      );
      const choice = data.choices?.[0];
      if (choice?.finish_reason !== "stop") throw new ProviderError(`stopped: ${choice?.finish_reason}`, 0);
      return choice.message?.content ?? "";
    },
  };
}

/** Tries each provider in turn. Null means none could answer, and the caller must have a plan without AI. */
export function createLlm(providers: Provider[], now: () => number = Date.now) {
  const restingUntil = new Map<string, number>();
  return {
    async generate(task: LlmTask): Promise<{ text: string; provider: string } | null> {
      for (const p of providers) {
        const key = `${p.name}:${task.background ?? false}`;
        if ((restingUntil.get(key) ?? 0) > now()) continue;
        try {
          const text = (await p.generate(task, AbortSignal.timeout(task.timeoutMs))).trim();
          if (text) return { text, provider: p.name };
        } catch (err) {
          // Rest a failing provider, so fans don't wait for the same timeout again and again.
          restingUntil.set(key, now() + (err instanceof ProviderError ? err.retryAfterMs : 10_000));
          console.warn(`[llm] ${key}: ${(err as Error).message}`);
        }
      }
      return null;
    },
  };
}

export const llm = createLlm([
  ...(config.geminiKey ? [gemini(config.geminiKey)] : []),
  ...(config.groqKey ? [groq(config.groqKey)] : []),
]);
