/**
 * The countries the product knows. The codes are the ones lawyer onboarding
 * stores, so one vocabulary covers sources, areas of law, prompts and lawyers.
 * Only IN has content today; DE is added as configuration and content in V3.
 */
export const countries = ["IN", "DE"] as const;
export type Country = (typeof countries)[number];

export function isCountry(v: unknown): v is Country {
  return typeof v === "string" && (countries as readonly string[]).includes(v);
}

/** Folder name for a country under sources/ and prompts/: "IN" → "in". */
export const countryDir = (c: Country) => c.toLowerCase();
