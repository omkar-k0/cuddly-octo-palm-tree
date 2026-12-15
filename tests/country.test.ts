import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import matter from "gray-matter";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { countries, isCountry } from "@/config/countries";
import { domains, promptFile, sourcesDir } from "@/config/domains";
import type { VerificationEvent } from "@/lib/admin/store";
import { loadAnswerSystemPrompt } from "@/lib/pipeline/prompts";
import { LocalFileRetriever, loadDomainDocuments } from "@/lib/retrieval/local";
import { sourceMetaSchema } from "@/lib/retrieval/types";
import { entryDir, type ManifestEntry } from "../scripts/scrape/manifest";

// Source of intent: the Milestone 0 country ticket. Every source carries a
// country, folders resolve per country, and a lawyer's verification survives
// the move because it keys on the source id and the body text, not the path.

async function mdFilesIn(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await mdFilesIn(p)));
    else if (e.name.endsWith(".md") && !e.name.startsWith("_") && e.name.toLowerCase() !== "readme.md") out.push(p);
  }
  return out;
}

describe("country type", () => {
  it("is the IN and DE vocabulary lawyer onboarding uses", () => {
    expect([...countries]).toEqual(["IN", "DE"]);
    expect(isCountry("IN")).toBe(true);
    expect(isCountry("in")).toBe(false);
    expect(isCountry("FR")).toBe(false);
  });
});

describe("the real source library", () => {
  it("parses every source file with country IN and skips none", async () => {
    const onDisk = await mdFilesIn(path.join(process.cwd(), "sources"));
    const loaded = (await Promise.all(domains.map((d) => loadDomainDocuments(process.cwd(), d.id)))).flat();
    expect(onDisk.length).toBeGreaterThan(100);
    expect(loaded).toHaveLength(onDisk.length);
    expect(new Set(loaded.map((d) => d.meta.country))).toEqual(new Set(["IN"]));
    expect(loaded.every((d) => d.path.startsWith(`sources${path.sep}in${path.sep}`))).toBe(true);
  });

  it("every domain serves IN and has a prompt for it", async () => {
    for (const d of domains) {
      expect(d.countries).toContain("IN");
      await expect(fs.access(promptFile(d.id, "IN"))).resolves.toBeUndefined();
    }
    await expect(loadAnswerSystemPrompt("employment")).resolves.toContain("Employment");
  });

  it("resolves folders per country", () => {
    expect(sourcesDir("real-estate", "IN")).toBe("sources/in/real-estate");
    expect(sourcesDir("employment", "DE")).toBe("sources/de/employment");
    expect(promptFile("technology-ip", "IN")).toBe("prompts/in/domains/technology-ip.md");
  });

  it("the template parses as a source", async () => {
    const raw = await fs.readFile(path.join(process.cwd(), "sources/_template.md"), "utf8");
    expect(sourceMetaSchema.safeParse(matter(raw).data).success).toBe(true);
  });
});

describe("scraper output folder", () => {
  it("writes an India Code entry under sources/in/<domain>", () => {
    const e: ManifestEntry = { domain: "real-estate", act: "The Karnataka Rent Act, 1999", state: "Karnataka", keywords: [] };
    expect(entryDir(e)).toBe("sources/in/real-estate");
  });
});

describe("a source on disk in a scratch library", () => {
  let root: string;
  const body = "A worker who has served five years is entitled to gratuity on resignation.";
  const file = (country: string | null) =>
    [
      "---",
      "id: scratch-gratuity",
      ...(country ? [`country: ${country}`] : []),
      "type: statute",
      "title: Gratuity",
      "act: Scratch Act, 1972",
      "section: Section 4",
      "verified: false",
      "keywords: [gratuity]",
      "---",
      body,
      "",
    ].join("\n");
  const put = async (rel: string, text: string) => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), text);
  };

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "country-test-"));
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it("is skipped when front-matter has no country", async () => {
    await put("sources/in/employment/a.md", file(null));
    expect(await loadDomainDocuments(root, "employment")).toHaveLength(0);
  });

  it("is skipped when its country is not its folder's country", async () => {
    await put("sources/in/employment/a.md", file("DE"));
    expect(await loadDomainDocuments(root, "employment")).toHaveLength(0);
  });

  it("stays verified after the move, and goes stale only when its text changes", async () => {
    // A decision recorded before the move: id plus a sha256 of the text the lawyer saw.
    const decision: VerificationEvent = {
      id: 1,
      source_id: "scratch-gratuity",
      status: "verified",
      note: "",
      reviewer: "lawyer@example.com",
      reviewer_user_id: null,
      content_hash: crypto.createHash("sha256").update(body).digest("hex"),
      created_at: "2026-11-20T10:00:00Z",
    };
    const overlay = async () => new Map([[decision.source_id, decision]]);
    const search = () => new LocalFileRetriever(root, 0, overlay).search({ text: "gratuity", domain: "employment", k: 3 });

    await put("sources/in/employment/a.md", file("IN"));
    expect((await search()).map((h) => [h.doc.meta.id, h.doc.meta.verified])).toEqual([["scratch-gratuity", true]]);

    await put("sources/in/employment/a.md", file("IN").replace("five years", "ten years"));
    expect((await search()).map((h) => h.doc.meta.verified)).toEqual([false]);
  });
});
