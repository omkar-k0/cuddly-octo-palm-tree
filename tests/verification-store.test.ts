import { afterEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { getDb, setDbForTests } from "@/lib/db";
import {
  contentHash,
  effectiveStatus,
  getStore,
  postgresStore,
  setStore,
  verificationOverlay,
  type VerificationStore,
} from "@/lib/admin/store";
import { LocalFileRetriever } from "@/lib/retrieval/local";

const U1 = "00000000-0000-4000-8000-000000000001";

/** A fresh in-memory database with migrations applied. */
async function freshDb() {
  const db = new PGlite();
  setDbForTests(async (text, params) => (await db.query<Record<string, unknown>>(text, params)).rows);
  const run = (await getDb())!;
  return { db, run };
}

async function exercise(store: VerificationStore) {
  const a = await store.record({ source_id: "s1", status: "needs_changes", note: "typo in (b)", reviewer: "l@x.in", reviewer_user_id: U1, content_hash: "h1" });
  await store.record({ source_id: "s2", status: "rejected", note: "wrong act", reviewer: "l@x.in", reviewer_user_id: null, content_hash: "h2" });
  const c = await store.record({ source_id: "s1", status: "verified", note: "", reviewer: "m@x.in", reviewer_user_id: null, content_hash: "h1" });
  expect(c.id).toBeGreaterThan(a.id);

  const latest = await store.latest();
  expect(latest.get("s1")?.status).toBe("verified");
  expect(latest.get("s1")?.reviewer).toBe("m@x.in");
  expect(latest.get("s2")?.status).toBe("rejected");

  const hist = await store.history("s1");
  expect(hist.map((h) => h.status)).toEqual(["verified", "needs_changes"]);
  expect(hist[1].note).toBe("typo in (b)");
  expect(hist[1].reviewer_user_id).toBe(U1);
  expect(hist[0].reviewer_user_id).toBeNull();
}

afterEach(() => {
  setStore(undefined);
  setDbForTests(null);
});

describe("verification store", () => {
  it("postgres store (PGlite, migrated) keeps an append-only log", async () => {
    const { db, run } = await freshDb();
    const store = postgresStore(run);
    await exercise(store);
    await expect(
      store.record({ source_id: "s3", status: "approved" as never, note: "", reviewer: "x", reviewer_user_id: null, content_hash: "h" }),
    ).rejects.toThrow();
    await db.close();
  });

  it("getStore builds on getDb", async () => {
    const { db } = await freshDb();
    const store = await getStore();
    expect(store?.kind).toBe("postgres");
    await exercise(store!);
    await db.close();
  });
});

describe("effective status", () => {
  const doc = { hash: "abc", frontMatterVerified: false };
  const ev = (status: "verified" | "rejected" | "needs_changes", content_hash = "abc") => ({
    id: 1, source_id: "x", status, note: "", reviewer: "r", reviewer_user_id: null, content_hash, created_at: "",
  });
  it("needs the reviewed text to match", () => {
    expect(effectiveStatus(doc, ev("verified"))).toBe("verified");
    expect(effectiveStatus(doc, ev("verified", "old"))).toBe("stale");
    expect(effectiveStatus(doc, ev("rejected"))).toBe("rejected");
    expect(effectiveStatus(doc, undefined)).toBe("unverified");
    expect(effectiveStatus({ ...doc, frontMatterVerified: true }, undefined)).toBe("verified");
  });
});

describe("retrieval uses lawyers' decisions", () => {
  it("drops rejected sources and marks every passage of a verified source verified", async () => {
    const { db, run } = await freshDb();
    const store = postgresStore(run);
    setStore(store);
    const base = new LocalFileRetriever(process.cwd(), 1.5);
    const q = { text: "I resigned in January 2026 after six years. Is gratuity payable?", domain: "employment" as const, k: 12 };
    const before = await base.search(q);
    const first = before[0];
    const second = before.find((h) => h.doc.meta.id !== first.doc.meta.id)!;
    expect(first.doc.meta.verified).toBe(false);

    // Lawyers review whole sources: the decision carries the hash of the whole body, not of a passage.
    await store.record({ source_id: first.doc.meta.id, status: "rejected", note: "", reviewer: "l", reviewer_user_id: null, content_hash: first.doc.hash });
    await store.record({ source_id: second.doc.meta.id, status: "verified", note: "", reviewer: "l", reviewer_user_id: null, content_hash: contentHash(second.doc.body) });

    const withOverlay = new LocalFileRetriever(process.cwd(), 1.5, verificationOverlay);
    const after = await withOverlay.search(q);
    expect(after.map((p) => p.doc.meta.id)).not.toContain(first.doc.meta.id);
    const ofSecond = after.filter((p) => p.doc.meta.id === second.doc.meta.id);
    expect(ofSecond.length).toBeGreaterThan(0);
    expect(ofSecond.every((p) => p.doc.meta.verified)).toBe(true);
    expect(after.filter((p) => p.doc.meta.id !== second.doc.meta.id).some((p) => p.doc.meta.verified)).toBe(false);
    await db.close();
  });

  it("does not count a verification of other text as verified", async () => {
    const { db, run } = await freshDb();
    const store = postgresStore(run);
    setStore(store);
    const q = { text: "I resigned in January 2026 after six years. Is gratuity payable?", domain: "employment" as const, k: 12 };
    const [top] = await new LocalFileRetriever(process.cwd(), 1.5).search(q);
    await store.record({ source_id: top.doc.meta.id, status: "verified", note: "", reviewer: "l", reviewer_user_id: null, content_hash: "hash-of-an-older-text" });
    const after = await new LocalFileRetriever(process.cwd(), 1.5, verificationOverlay).search(q);
    expect(after.filter((p) => p.doc.meta.id === top.doc.meta.id).every((p) => !p.doc.meta.verified)).toBe(true);
    await db.close();
  });
});
