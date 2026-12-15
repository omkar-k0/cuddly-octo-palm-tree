import fs from "node:fs/promises";
import path from "node:path";
import { type Country } from "@/config/countries";
import { promptFile, type DomainId } from "@/config/domains";
import { site } from "@/config/site";

const cache = new Map<string, Promise<string>>();

function read(rel: string): Promise<string> {
  let p = cache.get(rel);
  if (!p) {
    // Statically scoped to prompts/ so the bundler does not trace the whole project.
    p = fs.readFile(path.join(process.cwd(), "prompts", rel.replace(/^prompts\//, "")), "utf8");
    cache.set(rel, p);
  }
  return p;
}

export const loadClassifierPrompt = () => read("prompts/classifier.md");

/** Shared answer rules + the domain's own prompt. Stable per domain, so it caches. */
export async function loadAnswerSystemPrompt(domain: DomainId, country: Country = site.country): Promise<string> {
  const [base, own] = await Promise.all([read("prompts/answerer.md"), read(promptFile(domain, country))]);
  return `${base.trim()}\n\n---\n\n${own.trim()}\n`;
}
