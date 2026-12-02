import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor, fireEvent, cleanup, within } from "@testing-library/react";
import { renderApp } from "@/test/helpers/render-app";
import { supabase } from "@/integrations/supabase/client";
import VerificationDashboard from "@/components/admin/VerificationDashboard";
import MembersTab from "@/components/admin/MembersTab";
import type { AdminMember } from "@/lib/admin-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeChain(data: unknown, error: unknown = null) {
  const result = { data, error, count: Array.isArray(data) ? data.length : 0 };
  const chain: Record<string, unknown> = {
    select: () => chain,
    insert: () => chain,
    update: () => chain,
    delete: () => chain,
    eq: () => chain,
    neq: () => chain,
    in: () => chain,
    is: () => chain,
    gt: () => chain,
    gte: () => chain,
    lt: () => chain,
    lte: () => chain,
    ilike: () => chain,
    or: () => chain,
    order: () => chain,
    limit: () => chain,
    single: () => Promise.resolve(result),
    maybeSingle: () => Promise.resolve(result),
    then: (resolve: (v: unknown) => void) => Promise.resolve(result).then(resolve),
  };
  return chain;
}

function mockAuthenticatedAdmin() {
  vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
    data: {
      session: {
        user: { id: "admin-user-1", email: "admin@example.com" },
      },
    },
    error: null,
  } as never);
  vi.spyOn(supabase.auth, "onAuthStateChange").mockReturnValue({
    data: { subscription: { unsubscribe: vi.fn() } },
  } as never);
}

describe("Admin Verification & Members name single-source-of-truth rendering", () => {
  it("never renders 'Member Member' or 'Pending Verification' in VerificationDashboard (Global Admin)", async () => {
    mockAuthenticatedAdmin();

    vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "members") {
        return makeChain([
          {
            id: "pm-1",
            first_name: "Member",
            last_name: "Member",
            verification_level: 0,
            chapter_id: "ch-1",
          },
          {
            id: "pm-2",
            first_name: "Pending",
            last_name: "Verification",
            verification_level: 0,
            chapter_id: "ch-1",
          },
          {
            id: "pm-3",
            first_name: "Priya",
            last_name: "Member",
            verification_level: 0,
            chapter_id: "ch-1",
          },
          {
            id: "pm-4",
            first_name: "Aarav",
            last_name: "Shah",
            verification_level: 0,
            chapter_id: "ch-1",
          },
        ]) as never;
      }
      if (table === "verification_requests") {
        return makeChain([
          {
            id: "vr-1",
            member_id: "pm-1",
            requested_level: 1,
            status: "pending",
            created_at: "2026-12-01T10:00:00Z",
            notes: "Needs review",
            members: {
              first_name: "Member",
              last_name: "Member",
              chapter_id: "ch-1",
              verification_level: 0,
            },
          },
        ]) as never;
      }
      if (table === "matrimonial_profiles") {
        return makeChain([
          {
            id: "mp-1",
            created_at: "2026-12-01T10:00:00Z",
            members: {
              first_name: "Member",
              last_name: "Member",
              chapter_id: "ch-1",
            },
          },
        ]) as never;
      }
      return makeChain([]) as never;
    });

    vi.spyOn(supabase, "rpc").mockImplementation((fnName: string) => {
      if (fnName === "get_member_emails") {
        return Promise.resolve({
          data: [
            { member_id: "pm-1", email: "invitee1@example.com", email_confirmed_at: null },
            { member_id: "pm-2", email: "invitee2@example.com", email_confirmed_at: "2026-12-01T00:00:00Z" },
            { member_id: "pm-3", email: "priya@example.com", email_confirmed_at: null },
            { member_id: "pm-4", email: "aarav@example.com", email_confirmed_at: "2026-12-01T00:00:00Z" },
          ],
          error: null,
        }) as never;
      }
      return Promise.resolve({ data: [], error: null }) as never;
    });

    renderApp(<VerificationDashboard myChapterId={null} isGlobalAdmin={true} canSendReminders={true} />);

    await screen.findByText("Aarav Shah");

    expect(document.body.textContent).not.toMatch(/\bMember\s+Member\b/i);
    expect(document.body.textContent).not.toMatch(/\bPending\s+Verification\b/i);

    // Unnamed rows show email once as primary label + "Name pending onboarding" subtext
    expect(screen.getAllByText("invitee1@example.com")).toHaveLength(1);
    expect(screen.getAllByText("invitee2@example.com")).toHaveLength(1);
    expect(screen.getAllByText("Name pending onboarding")).toHaveLength(2);

    // Partial placeholder last_name is stripped
    expect(screen.getByText("Priya")).toBeInTheDocument();
    expect(screen.getByText("priya@example.com")).toBeInTheDocument();

    // Verification request and matrimonial review placeholder fallback
    expect(screen.getAllByText("Pending Onboarding").length).toBeGreaterThanOrEqual(2);
  });

  it("shows 'Pending Onboarding' for unnamed rows in Chapter Admin view without 'Member Member'", async () => {
    mockAuthenticatedAdmin();

    vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "members") {
        return makeChain([
          {
            id: "pm-1",
            first_name: "Member",
            last_name: "Member",
            verification_level: 0,
            chapter_id: "ch-1",
          },
        ]) as never;
      }
      return makeChain([]) as never;
    });

    renderApp(<VerificationDashboard myChapterId="ch-1" isGlobalAdmin={false} canSendReminders={true} />);

    expect(await screen.findByText("Pending Onboarding")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bMember\s+Member\b/i);
  });

  it("displays 'Pending Onboarding' in MembersTab and opens Edit dialog with blank name fields", async () => {
    mockAuthenticatedAdmin();

    const members: AdminMember[] = [
      {
        id: "m-stub",
        user_id: "u-stub",
        first_name: "Member",
        last_name: "Member",
        verification_level: 0,
        onboarding_completed: false,
        chapter_id: "ch-1",
        created_at: "2026-12-01T10:00:00Z",
        chapters: { name: "Ahmedabad" },
      },
    ];

    vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "members") {
        return makeChain({
          id: "m-stub",
          suspended: false,
          blocked: false,
          middle_names: null,
          gender: null,
          dob: null,
          birth_place: null,
          ekda: null,
          kuldevi: null,
        }) as never;
      }
      if (table === "chapters") return makeChain([{ id: "ch-1", name: "Ahmedabad" }]) as never;
      return makeChain([]) as never;
    });

    vi.spyOn(supabase, "rpc").mockImplementation((fnName: string) => {
      if (fnName === "get_member_emails") {
        return Promise.resolve({
          data: [{ member_id: "m-stub", email: "stub@example.com", email_confirmed_at: null }],
          error: null,
        }) as never;
      }
      return Promise.resolve({ data: [], error: null }) as never;
    });

    renderApp(<MembersTab members={members} myChapterId={null} isGlobalAdmin={true} canEdit={true} />);

    await screen.findByText("stub@example.com");
    const row = screen.getAllByRole("row")[1];
    expect(within(row).getByText("Pending Onboarding")).toBeInTheDocument();
    expect(within(row).getByText("stub@example.com")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bMember\s+Member\b/i);

    fireEvent.click(screen.getByRole("button", { name: "Edit member" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => {
      const inputs = within(dialog).getAllByRole("textbox");
      // First two textboxes are First Name and Last Name
      expect((inputs[0] as HTMLInputElement).value).toBe("");
      expect((inputs[1] as HTMLInputElement).value).toBe("");
    });
  });
});
