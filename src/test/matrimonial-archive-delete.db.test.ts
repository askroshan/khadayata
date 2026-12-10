import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, afterAll } from "vitest";
import { databaseUrl, withPg } from "@/test/helpers/local-pg";
import pg from "pg";

const dbUrl = databaseUrl();
const isLocal = /127\.0\.0\.1|localhost/.test(dbUrl);
const createdUserIds: string[] = [];
const createdProfileIds: string[] = [];

async function createUser(tag: string) {
  const email = `archive-db-${tag}-${Date.now()}@example.com`;
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO auth.users (email, aud, role, raw_user_meta_data, raw_app_meta_data)
       VALUES ($1, 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb)
       RETURNING id`,
      [email],
    );
    createdUserIds.push(rows[0].id);
    return { userId: rows[0].id, email };
  } finally {
    await client.end();
  }
}

afterAll(async () => {
  if (!createdUserIds.length && !createdProfileIds.length) return;
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    if (createdProfileIds.length) {
      await client.query(
        `DELETE FROM public.matrimonial_profiles_archive WHERE source_profile_id = ANY($1::uuid[])`,
        [createdProfileIds],
      );
      await client.query(
        `DELETE FROM public.matrimonial_profiles WHERE id = ANY($1::uuid[])`,
        [createdProfileIds],
      );
    }
    if (createdUserIds.length) {
      await client.query(`DELETE FROM public.members WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      await client.query(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
    }
  } finally {
    await client.end();
  }
});

describe("matrimonial archive-then-delete and email uniqueness", () => {
  it("migration archives a profile before deleting the live row", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "supabase/migrations/20261210000001_archive_and_delete_own_matrimonial_profile.sql"),
      "utf8",
    );
    const insertAt = sql.indexOf("INSERT INTO public.matrimonial_profiles_archive");
    const deleteAt = sql.indexOf("DELETE FROM public.matrimonial_profiles");
    expect(insertAt).toBeGreaterThan(-1);
    expect(deleteAt).toBeGreaterThan(insertAt);
    expect(sql.match(/DELETE FROM/g)).toHaveLength(1);
  });

  it.skipIf(!isLocal)("rejects a second live profile and a second member email, then archives before delete", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const contact = `live-${Date.now()}@example.com`;

    await withPg(async (client) => {
      const ownerMember = await client.query<{ id: string }>(
        `SELECT id FROM public.members WHERE user_id = $1`,
        [owner.userId],
      );
      const otherMember = await client.query<{ id: string }>(
        `SELECT id FROM public.members WHERE user_id = $1`,
        [other.userId],
      );
      expect(ownerMember.rows[0]?.id).toBeTruthy();
      expect(otherMember.rows[0]?.id).toBeTruthy();

      let memberEmailError = "";
      try {
        await client.query(`UPDATE public.members SET email = $1 WHERE id = $2`, [owner.email, otherMember.rows[0].id]);
      } catch (err) {
        memberEmailError = String(err);
      }
      expect(memberEmailError).toMatch(/member email already exists|23505/);
      const still = await client.query<{ email: string }>(
        `SELECT email FROM public.members WHERE id = $1`,
        [ownerMember.rows[0].id],
      );
      expect(still.rows[0].email).toBe(owner.email);

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO public.matrimonial_profiles (member_id, contact_email, preferences, visibility)
         VALUES ($1, $2, '{}'::jsonb, 'members')
         RETURNING id`,
        [ownerMember.rows[0].id, contact],
      );
      const profileId = inserted.rows[0].id;
      createdProfileIds.push(profileId);

      let profileError = "";
      try {
        await client.query(
          `INSERT INTO public.matrimonial_profiles (member_id, contact_email, preferences, visibility)
           VALUES ($1, $2, '{}'::jsonb, 'members')`,
          [otherMember.rows[0].id, contact.toUpperCase()],
        );
      } catch (err) {
        profileError = String(err);
      }
      expect(profileError).toMatch(/matrimonial profile email already exists|23505/);
      const liveCount = await client.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM public.matrimonial_profiles
         WHERE lower(btrim(contact_email)) = lower($1) AND is_deleted = false`,
        [contact],
      );
      expect(liveCount.rows[0].c).toBe("1");

      await client.query("BEGIN");
      try {
        await client.query("SET LOCAL ROLE authenticated");
        await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [other.userId]);
        await client.query(
          `SELECT set_config('request.jwt.claims', $1, true)`,
          [JSON.stringify({ sub: other.userId, role: "authenticated", email: other.email })],
        );
        let strangerError = "";
        try {
          await client.query(`SELECT public.archive_and_delete_own_matrimonial_profile($1)`, [profileId]);
        } catch (err) {
          strangerError = String(err);
        }
        expect(strangerError).toMatch(/not authorized|42501/);
        await client.query("ROLLBACK");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }

      let anonError = "";
      await client.query("BEGIN");
      try {
        await client.query("SET LOCAL ROLE anon");
        try {
          await client.query(`SELECT public.archive_and_delete_own_matrimonial_profile($1)`, [profileId]);
        } catch (err) {
          anonError = String(err);
        }
        await client.query("ROLLBACK");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
      expect(anonError).toMatch(/permission denied|42501/);

      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE authenticated");
      await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [owner.userId]);
      await client.query(
        `SELECT set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify({ sub: owner.userId, role: "authenticated", email: owner.email })],
      );
      await client.query(`SELECT public.archive_and_delete_own_matrimonial_profile($1)`, [profileId]);
      await client.query("RESET ROLE");
      const gone = await client.query(
        `SELECT id FROM public.matrimonial_profiles WHERE id = $1 AND is_deleted = false`,
        [profileId],
      );
      const archived = await client.query<{ source_profile_id: string }>(
        `SELECT source_profile_id FROM public.matrimonial_profiles_archive WHERE source_profile_id = $1`,
        [profileId],
      );
      expect(gone.rowCount).toBe(0);
      expect(archived.rows).toHaveLength(1);
      await client.query("COMMIT");
    });
  });
});
