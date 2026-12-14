import {
  buildInviteAuthMetadata,
  buildInviteMemberPatch,
  isStubMemberRow,
  pickInviteGreetingName,
} from "./name-utils.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

export const ALLOWED_ROLES = ["Global Admin", "Chapter Admin", "Data Steward", "Moderator"];
export const MAX_BATCH = 500;

export interface BulkInviteDeps {
  env: (key: string) => string | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createClient: (url: string, key: string, options?: any) => any;
  fetch: typeof globalThis.fetch;
}

export async function handleBulkInvite(
  req: Request,
  deps: BulkInviteDeps,
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = deps.env("SUPABASE_URL") ?? "";
    const serviceRoleKey = deps.env("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const callerJwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");

    const adminClient = deps.createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Validate caller identity and role
    const {
      data: { user: callerUser },
      error: callerErr,
    } = await adminClient.auth.getUser(callerJwt);
    if (callerErr || !callerUser) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: callerMember } = await adminClient
      .from("members")
      .select("id, first_name, last_name, chapter_id")
      .eq("user_id", callerUser.id)
      .maybeSingle();

    if (!callerMember) {
      return new Response(JSON.stringify({ error: "Caller has no member profile" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: roleRows } = await adminClient
      .from("role_assignments")
      .select("roles(name)")
      .eq("member_id", callerMember.id)
      .or("end_date.is.null,end_date.gte." + new Date().toISOString().split("T")[0]);

    const callerRoleNames = (roleRows ?? []).map(
      (ra: { roles: { name: string } | null }) => ra.roles?.name ?? "",
    );

    if (!callerRoleNames.some((n: string) => ALLOWED_ROLES.includes(n))) {
      return new Response(
        JSON.stringify({ error: "You do not have permission to bulk invite members" }),
        {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const isGlobalAdmin = callerRoleNames.includes("Global Admin");
    const callerChapterId = callerMember.chapter_id as string | null;

    // Parse request body
    const body = await req.json();
    const { emails, chapter_id, first_name } = body as {
      emails: string[];
      chapter_id?: string | null;
      first_name?: string;
    };

    if (!emails || !Array.isArray(emails) || emails.length === 0) {
      return new Response(JSON.stringify({ error: "No emails provided" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (emails.length > MAX_BATCH) {
      return new Response(
        JSON.stringify({ error: `Too many emails. Maximum ${MAX_BATCH} per batch.` }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // Determine the chapter to assign
    let targetChapterId: string | null = chapter_id ?? null;

    // Chapter Admin scope check
    if (!isGlobalAdmin && callerChapterId) {
      targetChapterId = callerChapterId;
    }

    const inviterName =
      [callerMember.first_name, callerMember.last_name].filter(Boolean).join(" ") || "The Admin";

    // Resolve chapter name for email
    let chapterName = "";
    if (targetChapterId) {
      const { data: ch } = await adminClient
        .from("chapters")
        .select("name")
        .eq("id", targetChapterId)
        .maybeSingle();
      chapterName = ch?.name ?? "";
    }

    // Fetch existing users in one call for dedup
    const { data: existingUsers } = await adminClient.auth.admin.listUsers({ perPage: 1000 });
    const existingUsersList: Array<{ id: string; email?: string }> = existingUsers?.users ?? [];
    const existingEmailSet = new Set(
      existingUsersList.map((u) => (u.email ?? "").toLowerCase()),
    );

    let sent = 0;
    let failed = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const rawEmail of emails) {
      const email = rawEmail.trim().toLowerCase();

      if (!email) {
        continue;
      }

      try {
        // Skip if already registered and fully onboarded
        let existingMemberRow: {
          onboarding_completed?: boolean | null;
          first_name?: string | null;
          last_name?: string | null;
        } | null = null;
        if (existingEmailSet.has(email)) {
          // Check if member is fully onboarded
          const user = existingUsersList.find(
            (u) => (u.email ?? "").toLowerCase() === email,
          )!;

          const { data: memberRow } = await adminClient
            .from("members")
            .select("onboarding_completed, first_name, last_name")
            .eq("user_id", user.id)
            .maybeSingle();
          existingMemberRow = memberRow;

          const isStub = isStubMemberRow(memberRow);

          if (memberRow && !isStub && memberRow.onboarding_completed === true) {
            skipped++;
            continue;
          }
        }

        const inviteMeta = buildInviteAuthMetadata(first_name);
        // Generate invite link
        const { data: linkData, error: linkErr } = await adminClient.auth.admin.generateLink({
          type: "invite",
          email,
          options: Object.keys(inviteMeta).length > 0 ? { data: inviteMeta } : undefined,
        });

        if (linkErr || !linkData?.properties?.action_link || !linkData?.user) {
          // If user already exists, try magiclink
          const { data: mlData, error: mlErr } = await adminClient.auth.admin.generateLink({
            type: "magiclink",
            email,
          });
          if (mlErr || !mlData?.properties?.action_link) {
            errors.push(`${email}: ${linkErr?.message ?? mlErr?.message ?? "failed to generate link"}`);
            failed++;
            continue;
          }
          // Update member row if needed without overwriting existing real names
          const persistedMember = await ensureMemberRow(
            adminClient,
            linkData?.user?.id ?? mlData.user?.id ?? "",
            first_name ?? "",
            "",
            targetChapterId,
          );
          const greetingName = pickInviteGreetingName(
            persistedMember ?? existingMemberRow,
            first_name,
          );
          // Send email
          const emailOk = await sendInviteEmail(
            deps.fetch,
            supabaseUrl,
            serviceRoleKey,
            email,
            greetingName,
            inviterName,
            chapterName,
            mlData.properties.action_link,
          );
          if (!emailOk) {
            failed++;
            errors.push(`${email}: email send failed`);
            continue;
          }
          sent++;
          continue;
        }

        // Ensure member row exists without writing placeholder names
        const persistedMember = await ensureMemberRow(
          adminClient,
          linkData.user.id,
          first_name ?? "",
          "",
          targetChapterId,
        );
        const greetingName = pickInviteGreetingName(
          persistedMember ?? existingMemberRow,
          first_name,
        );

        // Send invitation email
        const emailOk = await sendInviteEmail(
          deps.fetch,
          supabaseUrl,
          serviceRoleKey,
          email,
          greetingName,
          inviterName,
          chapterName,
          linkData.properties.action_link,
        );
        if (!emailOk) {
          failed++;
          errors.push(`${email}: email send failed`);
          continue;
        }

        sent++;
      } catch (err) {
        console.error("[bulk-invite] Error for", email, (err as Error).message);
        errors.push(`${email}: ${(err as Error).message}`);
        failed++;
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        sent,
        failed,
        skipped,
        errors: errors.slice(0, 20),
        total: emails.length,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[bulk-invite] Unhandled exception:", (err as Error).message);
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}

async function ensureMemberRow(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  userId: string,
  firstName: string,
  lastName: string,
  chapterId: string | null,
): Promise<{ first_name: string; last_name: string } | null> {
  if (!userId) return null;
  const { data: existing } = await client
    .from("members")
    .select("id, first_name, last_name, chapter_id")
    .eq("user_id", userId)
    .maybeSingle();

  const patch = buildInviteMemberPatch(existing, {
    first_name: firstName,
    last_name: lastName,
    chapter_id: chapterId,
  });

  if (existing) {
    await client.from("members").update(patch).eq("id", existing.id);
  } else {
    await client.from("members").insert({ user_id: userId, ...patch });
  }
  return { first_name: patch.first_name, last_name: patch.last_name };
}

async function sendInviteEmail(
  fetchFn: typeof globalThis.fetch,
  supabaseUrl: string,
  serviceRoleKey: string,
  email: string,
  firstName: string,
  inviterName: string,
  chapterName: string,
  actionLink: string,
): Promise<boolean> {
  const emailRes = await fetchFn(`${supabaseUrl}/functions/v1/send-email`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${serviceRoleKey}`,
      Apikey: serviceRoleKey,
    },
    body: JSON.stringify({
      to: email,
      template: "member_invitation",
      vars: {
        name: firstName,
        inviter_name: inviterName,
        chapter_name: chapterName,
        accept_url: actionLink,
      },
    }),
  });
  return emailRes.ok;
}
