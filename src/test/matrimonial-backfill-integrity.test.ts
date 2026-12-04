import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const PROJECT_ROOT = join(__dirname, "../..");

describe("matrimonial backfill & relink workflow integrity", () => {
  const workflowSrc = readFileSync(
    join(PROJECT_ROOT, ".github/workflows/verify-invite-matrimonial.yml"),
    "utf8",
  );
  const auditScriptSrc = readFileSync(
    join(PROJECT_ROOT, "scripts/audit-and-backfill-matrimonial-sheets.mjs"),
    "utf8",
  );
  const nowsodSrc = readFileSync(
    join(PROJECT_ROOT, "scripts/verify-nowsod.mjs"),
    "utf8",
  );
  const agentsSrc = readFileSync(join(PROJECT_ROOT, "AGENTS.md"), "utf8");
  const skillSrc = readFileSync(
    join(PROJECT_ROOT, ".gemini/skills/khadayata-delivery-guardrails/SKILL.md"),
    "utf8",
  );

  it("never contains DELETE FROM statements in the maintenance workflow", () => {
    expect(workflowSrc).not.toMatch(/DELETE\s+FROM/i);
  });

  it("documents the non-negotiable no-delete-without-permission guardrail in AGENTS.md and SKILL.md", () => {
    expect(agentsSrc).toMatch(/Never delete database records without explicit user permission/i);
    expect(skillSrc).toMatch(/Never delete any database record without explicit user permission/i);
  });

  it("retires Google Sheets dependency from the workflow (Postgres is the sole source of truth)", () => {
    expect(workflowSrc).not.toContain("audit-and-backfill-matrimonial-sheets.mjs");
    expect(workflowSrc).not.toContain("matrimonial_backfill.sql");
  });

  it("preserves non-placeholder first_name, last_name, and chapter_id when relinking m_dup onto m_canon", () => {
    expect(workflowSrc).toContain("m_canon.first_name");
    expect(workflowSrc).toContain("m_dup.first_name");
    expect(workflowSrc).toContain("m_canon.last_name");
    expect(workflowSrc).toContain("m_dup.last_name");
    expect(workflowSrc).toContain("COALESCE(m_canon.chapter_id, m_dup.chapter_id)");
    expect(workflowSrc).toContain("profiles_with_placeholder_name");
  });

  it("repairs placeholder member names from Google Sheets in audit-and-backfill-matrimonial-sheets.mjs", () => {
    expect(auditScriptSrc).toContain("isPlaceholderName");
    expect(auditScriptSrc).toContain("UPDATE public.members SET first_name =");
    expect(auditScriptSrc).toContain("member_names_repaired");
  });

  it("guards verify-nowsod.mjs against placeholder name leakage", () => {
    expect(nowsodSrc).toMatch(/Member\\s\+Member/);
    expect(nowsodSrc).toMatch(/Pending\\s\+Verification/);
  });

  it("guards verify-nowsod.mjs against broken images (naturalWidth check)", () => {
    expect(nowsodSrc).toContain("naturalWidth");
    expect(nowsodSrc).toContain("broken_image");
  });

  it("preserves photo_url during relink merges in the maintenance workflow", () => {
    expect(workflowSrc).toContain("COALESCE(NULLIF(m_canon.photo_url, ''), m_dup.photo_url)");
  });

  it("soft-archives coverage seed rows before tmp_relink and ignores deleted profiles during relink", () => {
    const seedIdx = workflowSrc.indexOf("SET is_deleted = true");
    const relinkIdx = workflowSrc.indexOf("CREATE TEMP TABLE tmp_relink");
    expect(seedIdx).toBeGreaterThan(-1);
    expect(relinkIdx).toBeGreaterThan(-1);
    expect(seedIdx).toBeLessThan(relinkIdx);
    expect(workflowSrc).toMatch(/mp2\.is_deleted\s*=\s*false/);
  });

  it("synchronizes members.photo_url and matrimonial_profiles.photos non-destructively", () => {
    expect(workflowSrc).toContain("profiles_photo_mismatch");
    expect(workflowSrc).toContain("SET photo_url = trim(mp.photos[1])");
    expect(workflowSrc).toContain("ARRAY[trim(m.photo_url)] || COALESCE(mp.photos[2:], ARRAY[]::text[])");
  });

  it("guards matrimonial_profiles relink UPDATE against table-level UNIQUE(member_id)", () => {
    expect(workflowSrc).toContain("mp_existing.member_id = tr.canon_member_id");
  });

  it("guards tmp_relink against overwriting child profiles with a different parent account and supports guardian_member_id", () => {
    expect(workflowSrc).toContain("guardian_member_id");
    expect(workflowSrc).toMatch(/m_canon\.gender[\s\S]*m_dup\.gender/);
    expect(workflowSrc).toMatch(/m_canon\.first_name[\s\S]*m_dup\.first_name/);
  });

  it("contains zero DELETE FROM or TRUNCATE statements in the 20261204 data integrity repair migration", () => {
    const repairSql = readFileSync(
      join(
        PROJECT_ROOT,
        "supabase/migrations/20261204000001_repair_matrimonial_data_integrity_and_guardian_rls.sql",
      ),
      "utf8",
    );
    expect(repairSql).not.toMatch(/DELETE\s+FROM/i);
    expect(repairSql).not.toMatch(/\bTRUNCATE\b/i);
  });
});
