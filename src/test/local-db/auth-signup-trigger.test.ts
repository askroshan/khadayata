import { describe, it, expect } from "vitest";
import { withPg } from "@/test/helpers/local-pg";

describe("auth signup trigger privilege invariant (handle_new_user)", () => {
  it("grants EXECUTE on public.handle_new_user() to supabase_auth_admin while revoking anon and authenticated", async () => {
    await withPg(async (client) => {
      const { rows } = await client.query<{ rolname: string; can_exec: boolean }>(`
        SELECT rolname,
               has_function_privilege(rolname, 'public.handle_new_user()', 'EXECUTE') AS can_exec
        FROM pg_roles
        WHERE rolname IN ('supabase_auth_admin', 'anon', 'authenticated')
      `);
      const byRole = Object.fromEntries(rows.map((r) => [r.rolname, r.can_exec]));
      expect(byRole.supabase_auth_admin).toBe(true);
      expect(byRole.anon).toBe(false);
      expect(byRole.authenticated).toBe(false);
    });
  });
});
