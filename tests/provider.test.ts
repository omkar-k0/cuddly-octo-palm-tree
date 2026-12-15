import { afterEach, describe, expect, it, vi } from "vitest";
import { liveModels, liveProvider, llmMode, openAiCompatibleConfig, provider } from "@/lib/pipeline/llm";

// Spec: docs/specs/milestone-0-spec.md, "Provider switch": mock is the default
// with no key, LLM_MODE is kept, and the OpenAI-compatible defaults are
// deepseek-v4.1-flash-1017 on https://api.experientiallabs.ai/v1.
const clean = () => {
  for (const k of [
    "LLM_PROVIDER",
    "LLM_MODE",
    "ANTHROPIC_API_KEY",
    "OPENAI_COMPATIBLE_API_KEY",
    "OPENAI_COMPATIBLE_BASE_URL",
    "OPENAI_COMPATIBLE_CLASSIFIER_MODEL",
    "OPENAI_COMPATIBLE_ANSWERER_MODEL",
  ])
    vi.stubEnv(k, "");
};

afterEach(() => vi.unstubAllEnvs());

describe("provider setting", () => {
  it("is mock with nothing set", () => {
    clean();
    expect(provider()).toBe("mock");
    expect(llmMode()).toBe("mock");
  });

  it("keeps Anthropic live when only its key is set, as before the setting existed", () => {
    clean();
    vi.stubEnv("ANTHROPIC_API_KEY", "k");
    expect(provider()).toBe("anthropic");
    expect(llmMode()).toBe("live");
  });

  it("goes live on openai-compatible only with its own key", () => {
    clean();
    vi.stubEnv("LLM_PROVIDER", "openai-compatible");
    expect(llmMode()).toBe("mock");
    vi.stubEnv("ANTHROPIC_API_KEY", "anthropic-key");
    expect(llmMode()).toBe("mock");
    vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "k");
    expect(llmMode()).toBe("live");
    expect(liveProvider()).toBe("openai-compatible");
  });

  it("lets LLM_MODE=mock win over keys for both providers", () => {
    clean();
    vi.stubEnv("LLM_PROVIDER", "openai-compatible");
    vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "k");
    vi.stubEnv("ANTHROPIC_API_KEY", "k");
    vi.stubEnv("LLM_MODE", "mock");
    expect(llmMode()).toBe("mock");
  });

  it("treats LLM_MODE=live with no provider chosen as Anthropic", () => {
    clean();
    vi.stubEnv("LLM_MODE", "live");
    expect(llmMode()).toBe("live");
    expect(liveProvider()).toBe("anthropic");
  });

  it("rejects an unknown provider name", () => {
    clean();
    vi.stubEnv("LLM_PROVIDER", "gpt");
    expect(() => provider()).toThrow(/LLM_PROVIDER/);
  });

  it("defaults the gateway and DeepSeek for both calls, and lets each be overridden", () => {
    clean();
    vi.stubEnv("LLM_PROVIDER", "openai-compatible");
    expect(openAiCompatibleConfig()).toMatchObject({
      baseUrl: "https://api.experientiallabs.ai/v1",
      classifierModel: "deepseek-v4.1-flash-1017",
      answererModel: "deepseek-v4.1-flash-1017",
    });
    vi.stubEnv("OPENAI_COMPATIBLE_BASE_URL", "http://localhost:9/v1/");
    vi.stubEnv("OPENAI_COMPATIBLE_ANSWERER_MODEL", "other-model");
    expect(liveModels()).toEqual({ provider: "openai-compatible", classifier: "deepseek-v4.1-flash-1017", answerer: "other-model" });
    expect(openAiCompatibleConfig().baseUrl).toBe("http://localhost:9/v1");
  });
});
