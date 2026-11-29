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

  it("executes the generated /tmp/matrimonial_backfill.sql before deleting it", () => {
    const execIdx = workflowSrc.indexOf("psql -U postgres -d postgres -v ON_ERROR_STOP=1 < /tmp/matrimonial_backfill.sql");
    const rmIdx = workflowSrc.indexOf("rm -f /tmp/matrimonial_db_snapshot.json /tmp/matrimonial_backfill.sql");
    expect(execIdx).toBeGreaterThan(-1);
    expect(rmIdx).toBeGreaterThan(execIdx);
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
});
