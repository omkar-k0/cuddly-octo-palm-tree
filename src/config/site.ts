import type { Country } from "./countries";

/** Product name and site-wide strings. */
export const site = {
  name: "Dem Fragen",
  /** The country whose law the legal pages (disclaimer, terms, privacy) are written for. */
  country: "IN" as Country,
  tagline: "Legal first information for India",
  description:
    "Describe a legal problem in plain words. Get a structured, cited explanation of where you stand under Indian law, and a clear signal when to see an advocate.",
  disclaimerShort:
    "This is legal information, not legal advice. It does not create an advocate–client relationship. For advice on your situation, consult an advocate enrolled with a State Bar Council.",
} as const;
