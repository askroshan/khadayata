export const CITIZENSHIP_OPTIONS = [
  "India",
  "USA",
  "Canada",
  "UK",
  "Australia",
  "New Zealand",
  "UAE",
  "Singapore",
  "Germany",
  "Kenya",
] as const;

const CITIZENSHIP_ALIASES: Record<string, string> = {
  in: "India",
  ind: "India",
  india: "India",
  indian: "India",
  bharat: "India",
  us: "USA",
  usa: "USA",
  "u.s.": "USA",
  "u.s.a.": "USA",
  "united states": "USA",
  "united states of america": "USA",
  american: "USA",
  ca: "Canada",
  can: "Canada",
  canada: "Canada",
  canadian: "Canada",
  uk: "UK",
  "u.k.": "UK",
  gb: "UK",
  britain: "UK",
  "great britain": "UK",
  "united kingdom": "UK",
  british: "UK",
  au: "Australia",
  aus: "Australia",
  australia: "Australia",
  australian: "Australia",
  nz: "New Zealand",
  "new zealand": "New Zealand",
  uae: "UAE",
  "u.a.e.": "UAE",
  "united arab emirates": "UAE",
  dubai: "UAE",
  sg: "Singapore",
  singapore: "Singapore",
  de: "Germany",
  germany: "Germany",
  ke: "Kenya",
  kenya: "Kenya",
};

/** Normalize a single citizenship/passport label to its canonical community display form. */
export function normalizeCitizenshipToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const canonical = CITIZENSHIP_ALIASES[trimmed.toLowerCase()];
  if (canonical) return canonical;
  return trimmed;
}

/** Parse single, dual, or delimited citizenship strings/arrays into a deduplicated list. */
export function parseCitizenships(raw: string | string[] | null | undefined): string[] {
  if (!raw) return [];
  const rawTokens = Array.isArray(raw)
    ? raw
    : String(raw).split(/[,;/&]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of rawTokens) {
    const normalized = normalizeCitizenshipToken(String(token ?? ""));
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

/** Format one or multiple citizenships into a canonical comma-separated string. */
export function formatCitizenships(values: string[] | string | null | undefined): string | null {
  const parsed = parseCitizenships(values);
  return parsed.length > 0 ? parsed.join(", ") : null;
}

/** Check whether a stored citizenship value includes the target country. */
export function hasCitizenship(raw: string | null | undefined, target: string): boolean {
  const normalizedTarget = normalizeCitizenshipToken(target).toLowerCase();
  if (!normalizedTarget) return false;
  return parseCitizenships(raw).some((c) => c.toLowerCase() === normalizedTarget);
}
