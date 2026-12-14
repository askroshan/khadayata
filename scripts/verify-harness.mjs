#!/usr/bin/env node
/**
 * 5-Pillar Verification Harness Chain:
 *  1. Server functions & BFF
 *  2. Routes & pages
 *  3. UI components
 *  4. Database & RLS policies (skipped automatically if --ci-only or no local DB)
 *  5. Security (authz, permissions, roles, masquerade, API keys, validation)
 *
 * Pass --strict-100 to also run `npm run test:coverage:100` (100% V8 coverage gate).
 */
import { spawnSync } from "node:child_process";

const args = new Set(process.argv.slice(2));
const ciOnly = args.has("--ci-only");
const strict100 = args.has("--strict-100");

const pillars = [
  {
    name: "1. Server functions & BFF (100% V8 handler coverage)",
    cmd: "npx",
    args: [
      "vitest",
      "run",
      "src/test/edge-functions",
      "src/test/edge-functions-contracts.test.ts",
      "src/test/masquerade-policy.test.ts",
      "src/test/email-templates.test.ts",
      "src/test/email-provider.test.ts",
      "src/test/admin-otp.test.ts",
      "--coverage.enabled",
      "--coverage.include=supabase/functions/**/handler.ts",
      "--coverage.include=supabase/functions/masquerade/policy.ts",
    ],
  },
  {
    name: "2. Routes & pages",
    cmd: "npx",
    args: [
      "vitest",
      "run",
      "src/test/navigation-integrity.test.ts",
      "src/test/route-guards.test.ts",
      "src/test/role-tab-matrix.test.ts",
      "src/test/matrimonial-profile-detail-hooks.test.tsx",
      "src/test/matrimonial-profile-form-prefs.test.tsx",
      "src/test/password-reset-flow.test.tsx",
    ],
  },
  {
    name: "3. UI components",
    cmd: "npx",
    args: [
      "vitest",
      "run",
      "src/test/masquerade-ui.test.tsx",
      "src/test/masquerade-layout.test.tsx",
      "src/test/avatar-upload-crop.test.tsx",
      "src/test/home-matrimonial-blocks.test.tsx",
      "src/test/member-photo-and-completion.test.tsx",
      "src/test/matrimonial-photo.test.tsx",
      "src/test/members-last-login.test.tsx",
      "src/test/toast-teardown.test.tsx",
      "src/test/verification-dashboard-names.test.tsx",
    ],
  },
  ...(!ciOnly
    ? [
        {
          name: "4. Database & RLS policies",
          cmd: "npx",
          args: ["vitest", "run", "src/test/local-db", "src/test/rls-invariants.test.ts"],
        },
      ]
    : []),
  {
    name: "5. Security",
    cmd: "npm",
    args: ["run", "test:security"],
  },
  ...(!ciOnly
    ? [
        {
          name: "6. Local E2E (signup + role flows)",
          cmd: "npx",
          args: [
            "playwright",
            "test",
            "e2e/account-signup-login.spec.ts",
            "e2e/role-authenticated.spec.ts",
          ],
          env: { ...process.env, PLAYWRIGHT_PORT: process.env.PLAYWRIGHT_PORT ?? "8085" },
        },
      ]
    : []),
  ...(strict100
    ? [
        {
          name: "6. 100% V8 Coverage Gate (COVERAGE_STRICT_100=1)",
          cmd: "npm",
          args: ["run", "test:coverage:100"],
        },
      ]
    : []),
];

const results = [];
let failed = false;

for (const pillar of pillars) {
  console.log(`\n=== [HARNESS] ${pillar.name} ===`);
  const res = spawnSync(pillar.cmd, pillar.args, {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: pillar.env ?? process.env,
  });
  const ok = res.status === 0;
  results.push({ name: pillar.name, ok });
  if (!ok) failed = true;
}

console.log("\n=== [HARNESS SUMMARY] ===");
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}`);
}

process.exit(failed ? 1 : 0);
