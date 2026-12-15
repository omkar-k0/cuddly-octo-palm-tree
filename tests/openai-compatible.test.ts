import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { classifyLive } from "@/lib/pipeline/classify";
import { completeJson, ModelFailure } from "@/lib/pipeline/openai-compatible";
import { answerQuery } from "@/lib/pipeline/run";

// Spec: docs/specs/milestone-0-spec.md, "Testing Decisions": the
// OpenAI-compatible client runs against a local stub HTTP server returning
// replies in the chat-completions shape (valid JSON, invalid JSON, HTTP error).

interface Recorded {
  url: string;
  authorization: string | undefined;
  body: { model: string; response_format: unknown; messages: { role: string; content: string }[] };
}

let server: Server;
let baseUrl: string;
let seen: Recorded[] = [];
/** What the stub does with the next request. */
let reply: (req: Recorded) => { status: number; body: string } = () => ({ status: 500, body: "" });

const completion = (content: string) => JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content } }] });

const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
  });

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const recorded: Recorded = {
      url: req.url ?? "",
      authorization: req.headers.authorization,
      body: JSON.parse((await readBody(req)) || "{}"),
    };
    seen.push(recorded);
    const r = reply(recorded);
    res.writeHead(r.status, { "Content-Type": "application/json" }).end(r.body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => new Promise((r) => server.close(r)));
afterEach(() => {
  seen = [];
  vi.unstubAllEnvs();
});

const config = () => ({ baseUrl, apiKey: "test-key", classifierModel: "c", answererModel: "a" });
const Pet = z.object({ name: z.string(), age: z.number().int().nullable() });
const call = (over: Partial<Parameters<typeof completeJson<z.infer<typeof Pet>>>[0]> = {}) =>
  completeJson({ model: "m1", system: "Describe the pet.", user: "Rex is 3.", schema: Pet, maxTokens: 100, config: config(), retryDelayMs: 0, ...over });
const failureOf = async (p: Promise<unknown>) => (await p.then(() => null, (e: unknown) => e)) as ModelFailure;

describe("completeJson against a stub gateway", () => {
  it("sends the key, model and a JSON request, and returns the validated reply", async () => {
    reply = () => ({ status: 200, body: completion('{"name":"Rex","age":3}') });
    await expect(call()).resolves.toEqual({ name: "Rex", age: 3 });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("/v1/chat/completions");
    expect(seen[0].authorization).toBe("Bearer test-key");
    expect(seen[0].body.model).toBe("m1");
    expect(seen[0].body.response_format).toEqual({ type: "json_object" });
    expect(seen[0].body.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(seen[0].body.messages[0].content).toContain("Describe the pet.");
    expect(seen[0].body.messages[0].content).toContain("JSON");
    expect(seen[0].body.messages[1].content).toBe("Rex is 3.");
  });

  it("accepts JSON the model wrapped in a Markdown fence", async () => {
    reply = () => ({ status: 200, body: completion('```json\n{"name":"Rex","age":null}\n```') });
    await expect(call()).resolves.toEqual({ name: "Rex", age: null });
  });

  it("treats text that is not JSON as a model failure", async () => {
    reply = () => ({ status: 200, body: completion("Sorry, I cannot help with that.") });
    const e = await failureOf(call());
    expect(e).toBeInstanceOf(ModelFailure);
    expect(e.kind).toBe("invalid_json");
  });

  it("treats JSON that fails the schema as a model failure", async () => {
    reply = () => ({ status: 200, body: completion('{"name":"Rex","age":"three"}') });
    expect((await failureOf(call())).kind).toBe("schema");
  });

  it("treats a reply with no choices as a model failure", async () => {
    reply = () => ({ status: 200, body: JSON.stringify({ choices: [] }) });
    expect((await failureOf(call())).kind).toBe("empty");
  });

  it("treats an HTTP error as a model failure without retrying a client error", async () => {
    reply = () => ({ status: 401, body: '{"error":{"message":"bad key"}}' });
    const e = await failureOf(call());
    expect(e.kind).toBe("http");
    expect(e.status).toBe(401);
    expect(e.message).not.toContain("bad key");
    expect(seen).toHaveLength(1);
  });

  it("retries a server error once, then succeeds", async () => {
    let n = 0;
    reply = () => (++n === 1 ? { status: 503, body: "" } : { status: 200, body: completion('{"name":"Rex","age":3}') });
    await expect(call()).resolves.toMatchObject({ name: "Rex" });
    expect(seen).toHaveLength(2);
  });

  it("reports a rate limit that persists", async () => {
    reply = () => ({ status: 429, body: "" });
    const e = await failureOf(call());
    expect(e.kind).toBe("rate_limited");
    expect(seen).toHaveLength(2);
  });

  it("gives up at its deadline, once, even when the request never settles", async () => {
    const hung = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise<Response>(() => {}));
    try {
      const started = Date.now();
      const e = await failureOf(call({ timeoutMs: 200, retries: 1 }));
      expect(e.kind).toBe("connection");
      // A timeout is not retried: the route's time budget would be gone.
      expect(hung).toHaveBeenCalledTimes(1);
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      hung.mockRestore();
    }
  });

  it("fails without calling out when no key is set", async () => {
    const e = await failureOf(call({ config: { ...config(), apiKey: undefined } }));
    expect(e.kind).toBe("config");
    expect(seen).toHaveLength(0);
  });
});

describe("pipeline on the openai-compatible provider", () => {
  const useStub = () => {
    vi.stubEnv("LLM_PROVIDER", "openai-compatible");
    vi.stubEnv("LLM_MODE", "");
    vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_BASE_URL", baseUrl);
    vi.stubEnv("OPENAI_COMPATIBLE_CLASSIFIER_MODEL", "stub-classifier");
    vi.stubEnv("OPENAI_COMPATIBLE_ANSWERER_MODEL", "stub-answerer");
  };
  const classifierJson = JSON.stringify({
    route: "employment",
    criminal: false,
    deadline_days: null,
    confidence: 0.9,
    event_date: null,
    state: null,
    local: null,
    search_terms: ["gratuity"],
  });
  const answerJson = (citations: { label: string; pinpoint: string | null }[]) =>
    JSON.stringify({
      unverifiable: false,
      summary: "Gratuity is payable after five years [S1].",
      steps: ["Apply in writing."],
      citations,
      confidence: 0.8,
      deadline_days: null,
      follow_ups: [],
    });
  const route = (answer: string) => (r: Recorded) =>
    r.body.model === "stub-classifier"
      ? { status: 200, body: completion(classifierJson) }
      : { status: 200, body: completion(answer) };
  const q = "I resigned after six years with my employer. Is gratuity payable to me?";

  it("answers live, names the models, and keeps only citations to retrieved passages", async () => {
    useStub();
    reply = route(answerJson([{ label: "S1", pinpoint: "(1)" }, { label: "S99", pinpoint: null }]));
    const { response, trace } = await answerQuery(q, { today: "2026-11-15" });
    expect(response.mode).toBe("live");
    expect(response.model).toBe("stub-classifier + stub-answerer");
    expect(trace.models).toEqual({ provider: "openai-compatible", classifier: "stub-classifier", answerer: "stub-answerer" });
    expect(response.status).toBe("answered");
    expect(response.citations).toHaveLength(1);
    expect(response.citations[0].source_id).toBe(trace.retrieved[0]);
    expect(seen.map((r) => r.body.model)).toEqual(["stub-classifier", "stub-answerer"]);
    expect(seen[1].body.messages[1].content).toContain("<sources>");
  });

  it("never sends personal details to the gateway", async () => {
    useStub();
    reply = route(answerJson([{ label: "S1", pinpoint: null }]));
    await answerQuery("My name is Ravi Shah, phone 9876543210. My employer has not paid my gratuity.", { today: "2026-11-15" });
    expect(seen.length).toBe(2);
    for (const r of seen) expect(JSON.stringify(r.body)).not.toMatch(/9876543210|Ravi/);
  });

  it("fails the request when the answerer returns invalid JSON", async () => {
    useStub();
    reply = route("not json");
    await expect(answerQuery(q, { today: "2026-11-15" })).rejects.toMatchObject({ kind: "invalid_json" });
  });

  it("fails the request when the classifier fails the schema", async () => {
    useStub();
    reply = () => ({ status: 200, body: completion('{"route":"astrology"}') });
    await expect(classifyLive(q, { today: "2026-11-15" })).rejects.toMatchObject({ kind: "schema" });
  });

  it("stays mock, with no label and no call, when LLM_MODE=mock", async () => {
    useStub();
    vi.stubEnv("LLM_MODE", "mock");
    const { response, trace } = await answerQuery(q, { today: "2026-11-15" });
    expect(response.mode).toBe("mock");
    expect(response.model).toBeNull();
    expect(trace.models).toBeNull();
    expect(seen).toHaveLength(0);
  });
});
