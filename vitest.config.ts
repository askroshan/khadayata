import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Live auth suites share the singleton supabase client; parallel files race sessions.
    fileParallelism: false,
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "json-summary", "html"],
      reportsDirectory: "./coverage",
      // Still emit reports when a live-Kong suite flakes so integrators can read honest %.
      reportOnFailure: true,
      include: [
        "src/**/*.{ts,tsx}",
        "supabase/functions/**/handler.ts",
        "supabase/functions/masquerade/policy.ts",
        "supabase/functions/send-email/templates.ts",
      ],
      exclude: [
        "src/test/**",
        "src/integrations/supabase/types.ts",
        "src/vite-env.d.ts",
        "src/main.tsx",
        "**/*.d.ts",
      ],
      // Gate: pure libs except async supabase-bound event-notifications (~25% until
      // authenticated notify paths are E2E'd). Raise toward 100% in follow-up PRs.
      thresholds: {
        "src/lib/**": {
          lines: 80,
          statements: 80,
          functions: 90,
          branches: 70,
        },
        "src/lib/signup-uniqueness.ts": {
          statements: 100,
          lines: 100,
          functions: 100,
          branches: 100,
        },
        "src/lib/matrimonial-profile-archive.ts": {
          statements: 100,
          lines: 100,
          functions: 100,
          branches: 100,
        },
        "src/lib/matrimonial-form-draft.ts": {
          statements: 100,
          lines: 100,
          functions: 100,
          branches: 100,
        },
        "src/lib/masquerade.ts": {
          statements: 100,
          lines: 100,
          functions: 100,
          branches: 100,
        },
        "supabase/functions/masquerade/policy.ts": {
          statements: 100,
          lines: 100,
          functions: 100,
          branches: 100,
        },
        "supabase/functions/**/handler.ts": {
          statements: 100,
          lines: 100,
          functions: 100,
          branches: 100,
        },
        ...(process.env.COVERAGE_STRICT_100 === "1"
          ? {
              // 5-pillar 100% harness gate (Server functions & BFF, Routes & pages,
              // UI components, Security libs; DB & RLS verified via npm run test:db).
              "supabase/functions/**/*.ts": {
                statements: 100,
                lines: 100,
                functions: 100,
                branches: 100,
              },
              "src/pages/**/*.{ts,tsx}": {
                statements: 100,
                lines: 100,
                functions: 100,
                branches: 100,
              },
              "src/components/**/*.{ts,tsx}": {
                statements: 100,
                lines: 100,
                functions: 100,
                branches: 100,
              },
              "src/lib/admin-utils.ts": {
                statements: 100,
                lines: 100,
                functions: 100,
                branches: 100,
              },
              "src/lib/file-validation.ts": {
                statements: 100,
                lines: 100,
                functions: 100,
                branches: 100,
              },
            }
          : {}),
      },
    },
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
