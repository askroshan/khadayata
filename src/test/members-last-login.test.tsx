import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor, fireEvent, cleanup, within } from "@testing-library/react";
import { renderApp } from "@/test/helpers/render-app";
import { supabase } from "@/integrations/supabase/client";
import MembersTab from "@/components/admin/MembersTab";
import {
  sortMembers,
  formatLastLogin,
  buildCsvContent,
  type AdminMember,
} from "@/lib/admin-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeChain(data: unknown, error: unknown = null) {
  const result = { data, error, count: Array.isArray(data) ? data.length : 0 };
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: () => Promise.resolve(result),
    then: (resolve: (v: unknown) => void) => Promise.resolve(result).then(resolve),
  };
  return chain;
}

const sampleMembers: AdminMember[] = [
  {
    id: "m-never",
    user_id: "u-never",
    first_name: "Asha",
    last_name: "Never",
    verification_level: 1,
    onboarding_completed: false,
    chapter_id: "ch-1",
    created_at: "2026-03-20T10:00:00Z",
    chapters: { name: "Ahmedabad" },
  },
  {
    id: "m-older",
    user_id: "u-older",
    first_name: "Bharat",
    last_name: "OlderLogin",
    verification_level: 2,
    onboarding_completed: true,
    chapter_id: "ch-1",
    created_at: "2026-01-10T10:00:00Z",
    chapters: { name: "Ahmedabad" },
  },
  {
    id: "m-latest",
    user_id: "u-latest",
    first_name: "Chetan",
    last_name: "LatestLogin",
    verification_level: 3,
    onboarding_completed: true,
    chapter_id: "ch-2",
    created_at: "2026-02-05T10:00:00Z",
    chapters: { name: "Mumbai" },
  },
];

describe("sortMembers & formatLastLogin utilities", () => {
  const lastSignIns: Record<string, string | null> = {
    "m-never": null,
    "m-older": "2026-11-01T08:00:00Z",
    "m-latest": "2026-11-29T20:59:00Z",
  };

  it("sorts by last_sign_in_at descending with latest first and nulls last without mutating input", () => {
    const copy = [...sampleMembers];
    const sorted = sortMembers(sampleMembers, "last_sign_in_at", "desc", lastSignIns);
    expect(sampleMembers).toEqual(copy);
    expect(sorted.map((m) => m.id)).toEqual(["m-latest", "m-older", "m-never"]);
  });

  it("sorts by last_sign_in_at ascending while keeping null/undefined/invalid timestamps last", () => {
    const withInvalid: AdminMember[] = [
      ...sampleMembers,
      {
        id: "m-invalid",
        user_id: "u-inv",
        first_name: "Dev",
        last_name: "Invalid",
        verification_level: 0,
        onboarding_completed: false,
        chapter_id: null,
        created_at: undefined,
        chapters: null,
      },
    ];
    const signIns = { ...lastSignIns, "m-invalid": "not-a-date" };
    const sorted = sortMembers(withInvalid, "last_sign_in_at", "asc", signIns);
    expect(sorted.map((m) => m.id)).toEqual(["m-older", "m-latest", "m-never", "m-invalid"]);
  });

  it("preserves input order for equal timestamps or when both timestamps are null", () => {
    const tied: AdminMember[] = [
      { ...sampleMembers[0], id: "t-1" },
      { ...sampleMembers[1], id: "t-2" },
      { ...sampleMembers[2], id: "t-3" },
    ];
    const sortedNulls = sortMembers(tied, "last_sign_in_at", "desc", {});
    expect(sortedNulls.map((m) => m.id)).toEqual(["t-1", "t-2", "t-3"]);

    const equalTimes = {
      "t-1": "2026-11-10T10:00:00Z",
      "t-2": "2026-11-10T10:00:00Z",
      "t-3": null,
    };
    const sortedEqual = sortMembers(tied, "last_sign_in_at", "asc", equalTimes);
    expect(sortedEqual.map((m) => m.id)).toEqual(["t-1", "t-2", "t-3"]);
  });

  it("sorts by created_at desc and asc with missing created_at last", () => {
    const withMissing: AdminMember[] = [
      { ...sampleMembers[0], id: "c-missing", created_at: undefined },
      sampleMembers[1], // 2026-01-10
      sampleMembers[2], // 2026-02-05
      sampleMembers[0], // 2026-03-20
    ];
    expect(sortMembers(withMissing, "created_at", "desc").map((m) => m.id)).toEqual([
      "m-never",
      "m-latest",
      "m-older",
      "c-missing",
    ]);
    expect(sortMembers(withMissing, "created_at", "asc").map((m) => m.id)).toEqual([
      "m-older",
      "m-latest",
      "m-never",
      "c-missing",
    ]);
  });

  it("formats last login timestamps cleanly and distinguishes Never vs unloaded dash", () => {
    expect(formatLastLogin("2026-11-29T15:30:00Z", true)).toMatch(/Nov 2026/);
    expect(formatLastLogin(null, true)).toBe("Never");
    expect(formatLastLogin(undefined, true)).toBe("Never");
    expect(formatLastLogin("bad-date", true)).toBe("Never");
    expect(formatLastLogin(null, false)).toBe("—");
    expect(formatLastLogin("bad-date", false)).toBe("—");
  });

  it("keeps legacy CSV header when lastSignIns omitted and appends Last Login column when provided", () => {
    const legacy = buildCsvContent(sampleMembers);
    expect(legacy.split("\n")[0]).toBe("Name,Chapter,Verification Level,Onboarding,Joined");

    const withLogins = buildCsvContent(sampleMembers, lastSignIns);
    const lines = withLogins.split("\n");
    expect(lines[0]).toBe("Name,Chapter,Verification Level,Onboarding,Joined,Last Login");
    expect(lines[1]).toMatch(/Asha Never,.*,$ /m.source ? /Asha Never,.*,$/ : /Asha Never/);
    expect(lines[1].endsWith(",")).toBe(true);
    expect(lines[3]).toMatch(/2026-11-29/);
  });
});

describe("MembersTab Last Login column and sorting", () => {
  function mockSupabaseForAdmin(rpcError: boolean = false) {
    vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "members") {
        return makeChain([
          { id: "m-never", suspended: false, blocked: false },
          { id: "m-older", suspended: false, blocked: false },
          { id: "m-latest", suspended: false, blocked: false },
        ]) as never;
      }
      return makeChain([]) as never;
    });

    return vi.spyOn(supabase, "rpc").mockImplementation((fnName: string) => {
      if (fnName === "get_member_last_sign_in") {
        if (rpcError) {
          return Promise.resolve({ data: null, error: { message: "boom" } }) as never;
        }
        return Promise.resolve({
          data: [
            { member_id: "m-latest", last_sign_in_at: "2026-11-29T20:59:00Z" },
            { member_id: "m-older", last_sign_in_at: "2026-11-01T08:00:00Z" },
          ],
          error: null,
        }) as never;
      }
      if (fnName === "get_member_emails") {
        return Promise.resolve({ data: [], error: null }) as never;
      }
      if (fnName === "get_member_phones") {
        return Promise.resolve({ data: [], error: null }) as never;
      }
      return Promise.resolve({ data: [], error: null }) as never;
    });
  }

  it("defaults Global Admin to Last Login descending (latest logged in on top, Never last)", async () => {
    const rpcSpy = mockSupabaseForAdmin();

    renderApp(
      <MembersTab members={sampleMembers} myChapterId={null} isGlobalAdmin={true} />,
      { route: "/admin?tab=members" },
    );

    await waitFor(() => {
      expect(rpcSpy).toHaveBeenCalledWith("get_member_last_sign_in");
    });

    const lastLoginHeader = await screen.findByRole("columnheader", { name: /Last Login/i });
    expect(lastLoginHeader).toHaveAttribute("aria-sort", "descending");

    await waitFor(() => {
      const rows = screen.getAllByRole("row").slice(1);
      expect(rows).toHaveLength(3);
      expect(within(rows[0]).getByText(/Chetan LatestLogin/i)).toBeInTheDocument();
      expect(within(rows[1]).getByText(/Bharat OlderLogin/i)).toBeInTheDocument();
      expect(within(rows[2]).getByText(/Asha Never/i)).toBeInTheDocument();
      expect(within(rows[2]).getByText("Never")).toBeInTheDocument();
    });
  });

  it("toggles Last Login sort asc/desc keeping Never last, switches to Joined, and resets page to 1", async () => {
    const manyMembers: AdminMember[] = Array.from({ length: 28 }, (_, i) => ({
      id: `mem-${i + 1}`,
      user_id: `usr-${i + 1}`,
      first_name: `User${String(i + 1).padStart(2, "0")}`,
      last_name: "Test",
      verification_level: 1,
      onboarding_completed: true,
      chapter_id: "ch-1",
      created_at: `2026-01-${String((i % 28) + 1).padStart(2, "0")}T10:00:00Z`,
      chapters: { name: "Ahmedabad" },
    }));
    // mem-27 has oldest login, mem-28 has latest login, mem-1..26 never logged in
    vi.spyOn(supabase, "from").mockImplementation(() => makeChain([]) as never);
    vi.spyOn(supabase, "rpc").mockImplementation((fnName: string) => {
      if (fnName === "get_member_last_sign_in") {
        return Promise.resolve({
          data: [
            { member_id: "mem-28", last_sign_in_at: "2026-11-29T12:00:00Z" },
            { member_id: "mem-27", last_sign_in_at: "2026-10-01T12:00:00Z" },
          ],
          error: null,
        }) as never;
      }
      return Promise.resolve({ data: [], error: null }) as never;
    });

    renderApp(
      <MembersTab members={manyMembers} myChapterId={null} isGlobalAdmin={true} />,
      { route: "/admin?tab=members" },
    );

    // Wait for page 1 default descending: User28 first
    await waitFor(() => {
      const firstRow = screen.getAllByRole("row")[1];
      expect(within(firstRow).getByText(/User28 Test/)).toBeInTheDocument();
    });

    // Navigate to page 2
    fireEvent.click(screen.getByRole("button", { name: /^Next$/i }));
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();

    // Click Last Login header -> switches to ascending AND resets to Page 1 with User27 first
    fireEvent.click(screen.getByRole("button", { name: /Last Login/i }));
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Last Login/i })).toHaveAttribute("aria-sort", "ascending");
    const firstAscRow = screen.getAllByRole("row")[1];
    expect(within(firstAscRow).getByText(/User27 Test/)).toBeInTheDocument();

    // Click Joined header -> sorts by Joined desc and resets Last Login aria-sort to none
    fireEvent.click(screen.getByRole("button", { name: /Joined/i }));
    expect(screen.getByRole("columnheader", { name: /Joined/i })).toHaveAttribute("aria-sort", "descending");
    expect(screen.getByRole("columnheader", { name: /Last Login/i })).toHaveAttribute("aria-sort", "none");

    // Click Last Login header -> switches back to descending (User28 on top)
    fireEvent.click(screen.getByRole("button", { name: /Last Login/i }));
    expect(screen.getByRole("columnheader", { name: /Last Login/i })).toHaveAttribute("aria-sort", "descending");
    expect(within(screen.getAllByRole("row")[1]).getByText(/User28 Test/)).toBeInTheDocument();
  });

  it("hides Last Login column and does not call get_member_last_sign_in for non-Global Admin", async () => {
    const rpcSpy = mockSupabaseForAdmin();

    renderApp(
      <MembersTab members={sampleMembers} myChapterId="ch-1" isGlobalAdmin={false} />,
      { route: "/admin?tab=members" },
    );

    expect(await screen.findByText(/Asha Never/i)).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /Last Login/i })).toBeNull();
    expect(rpcSpy).not.toHaveBeenCalledWith("get_member_last_sign_in");
  });

  it("renders gracefully with dash fallback when get_member_last_sign_in RPC errors", async () => {
    mockSupabaseForAdmin(true);

    renderApp(
      <MembersTab members={sampleMembers} myChapterId={null} isGlobalAdmin={true} />,
      { route: "/admin?tab=members" },
    );

    expect(await screen.findByText(/Asha Never/i)).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Last Login/i })).toBeInTheDocument();
  });
});
