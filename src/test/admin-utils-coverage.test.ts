import { describe, it, expect, vi, afterEach } from "vitest";
import {
  buildAdminUrl,
  buildCsvContent,
  exportFilteredCsv,
  filterMembers,
  firstAccessibleAdminTab,
  formatLastLogin,
  getEditDisabledReason,
  getLevelChangeDisabledReason,
  resolveAdminTab,
  sortMembers,
  type AdminMember,
  type UserRoles,
} from "@/lib/admin-utils";

const NO_ROLES: UserRoles = {
  isGlobalAdmin: false,
  isChapterAdmin: false,
  isDataSteward: false,
  isDirectoryManager: false,
  isEventManager: false,
  isFinanceAdmin: false,
  isPublisher: false,
  isModerator: false,
};

const SAMPLE_MEMBERS: AdminMember[] = [
  {
    id: "m1",
    first_name: "Aarav",
    last_name: 'Shah, "Jr"',
    chapter_id: "ch-1",
    verification_level: 2,
    onboarding_completed: true,
    created_at: "2026-01-15T10:00:00Z",
    chapters: { name: "Chicago, IL" },
  },
  {
    id: "m2",
    first_name: "Priya",
    last_name: "Patel",
    chapter_id: null,
    verification_level: 99,
    onboarding_completed: false,
    created_at: "",
    chapters: null,
  },
];

describe("admin-utils full coverage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("buildCsvContent escapes commas/quotes and handles optional lastSignIns", () => {
    const withoutLogin = buildCsvContent(SAMPLE_MEMBERS);
    expect(withoutLogin).toContain("Name,Chapter,Verification Level,Onboarding,Joined");
    expect(withoutLogin).not.toContain("Last Login");
    expect(withoutLogin).toContain('"Aarav Shah, ""Jr"""');
    expect(withoutLogin).toContain('"Chicago, IL"');
    expect(withoutLogin).toContain("L99 — Unknown");
    expect(withoutLogin).toContain("Pending");

    const withLogin = buildCsvContent(SAMPLE_MEMBERS, {
      m1: "2026-05-01T14:30:00Z",
      m2: null,
    });
    expect(withLogin).toContain("Last Login");
    expect(withLogin).toContain("2026-05-01");
  });

  it("exportFilteredCsv creates a blob URL, clicks anchor, and revokes URL", () => {
    const createObjectURL = vi.fn(() => "blob:mock-csv");
    const revokeObjectURL = vi.fn();
    const click = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const el = origCreateElement(tag);
      if (tag === "a") {
        el.click = click;
      }
      return el;
    });

    exportFilteredCsv(SAMPLE_MEMBERS);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-csv");
  });

  it("firstAccessibleAdminTab honors preferred tab or falls back cleanly", () => {
    expect(firstAccessibleAdminTab({ ...NO_ROLES, isEventManager: true }, "events")).toBe("events");
    expect(firstAccessibleAdminTab({ ...NO_ROLES, isEventManager: true }, "chapters")).toBe("events");
    expect(firstAccessibleAdminTab({ ...NO_ROLES, isFinanceAdmin: true })).toBe("finance");
    expect(firstAccessibleAdminTab(NO_ROLES)).toBe("stats");
  });

  it("getEditDisabledReason and getLevelChangeDisabledReason cover all guards", () => {
    const ga = { id: "u1", roles: ["Global Admin"], chapter_id: "ch-1" };
    const ca = { id: "u2", roles: ["Chapter Admin"], chapter_id: "ch-1" };
    const regular = { id: "u3", roles: [], chapter_id: "ch-1" };

    expect(getEditDisabledReason(ga, { id: "m1", chapter_id: "ch-2", verification_level: 2 })).toBeNull();
    expect(getEditDisabledReason(ca, { id: "m1", chapter_id: "ch-2", verification_level: 2 })).toBe(
      "This member belongs to a different chapter"
    );
    expect(getEditDisabledReason(regular, { id: "m1", chapter_id: "ch-1", verification_level: 2 })).toBe(
      "You do not have permission to edit members"
    );

    expect(getLevelChangeDisabledReason(regular, { id: "m1", chapter_id: "ch-1", verification_level: 2 }, "up")).toBe(
      "You do not have permission to edit members"
    );
    expect(getLevelChangeDisabledReason(ga, { id: "m1", chapter_id: "ch-1", verification_level: 5 }, "up")).toBe(
      "Already at maximum level (L5 Patron)"
    );
    expect(getLevelChangeDisabledReason(ga, { id: "m1", chapter_id: "ch-1", verification_level: 0 }, "down")).toBe(
      "Already at minimum level (L0 Basic)"
    );
    expect(getLevelChangeDisabledReason(ga, { id: "m1", chapter_id: "ch-1", verification_level: 2 }, "up")).toBeNull();
  });

  it("formatLastLogin and sortMembers handle null/equal timestamps", () => {
    expect(formatLastLogin(null, true)).toBe("Never");
    expect(formatLastLogin(null, false)).toBe("—");
    expect(formatLastLogin("2026-05-01T14:30:00Z", true)).toContain("2026");

    const equal = [
      { id: "a", created_at: "2026-01-01T00:00:00Z" },
      { id: "b", created_at: "2026-01-01T00:00:00Z" },
      { id: "c", created_at: null },
      { id: "d", created_at: "not-a-date" },
    ];
    const sorted = sortMembers(equal, "created_at", "asc");
    expect(sorted.map((x) => x.id).slice(2)).toEqual(["c", "d"]);

    const signInMembers = [
      { id: "x", created_at: "2026-01-01T00:00:00Z" },
      { id: "y", created_at: "2026-01-02T00:00:00Z" },
      { id: "z", created_at: "2026-01-03T00:00:00Z" },
    ];
    const lastSignIns = {
      x: null,
      y: "2026-02-01T00:00:00Z",
      z: "2026-03-01T00:00:00Z",
    };
    expect(sortMembers(signInMembers, "last_sign_in_at", "desc", lastSignIns).map((m) => m.id)).toEqual([
      "z",
      "y",
      "x",
    ]);
    expect(sortMembers(signInMembers, "last_sign_in_at", "asc", lastSignIns).map((m) => m.id)).toEqual([
      "y",
      "z",
      "x",
    ]);
  });

  it("resolveAdminTab handles null, aliases, valid tabs, and unknown tabs", () => {
    expect(resolveAdminTab(null)).toBe("stats");
    expect(resolveAdminTab("")).toBe("stats");
    expect(resolveAdminTab("publisher")).toBe("news-publisher");
    expect(resolveAdminTab("tags")).toBe("tag-requests");
    expect(resolveAdminTab("keywords")).toBe("banned-keywords");
    expect(resolveAdminTab("members")).toBe("members");
    expect(resolveAdminTab("nonexistent-tab")).toBe("stats");
  });

  it("buildAdminUrl builds URLs with and without extra params", () => {
    expect(buildAdminUrl("members")).toBe("/admin?tab=members");
    expect(buildAdminUrl("members", { search: "shah", empty: "" })).toBe("/admin?tab=members&search=shah");
  });

  it("filterMembers covers search, level, status, and date filters", () => {
    const members: AdminMember[] = [
      {
        id: "m1",
        user_id: "u1",
        first_name: "Aarav",
        last_name: "Shah",
        chapter_id: "ch-1",
        verification_level: 2,
        onboarding_completed: true,
        created_at: "2026-01-15T10:00:00Z",
        chapters: { name: "Chicago" },
      },
      {
        id: "m2",
        user_id: "u2",
        first_name: "Priya",
        last_name: "Patel",
        chapter_id: null,
        verification_level: 0,
        onboarding_completed: false,
        created_at: "2026-03-20T10:00:00Z",
        chapters: null,
      },
      {
        id: "m3",
        user_id: "u3",
        first_name: "Dev",
        last_name: "Mehta",
        chapter_id: "ch-2",
        verification_level: 1,
        onboarding_completed: true,
        created_at: undefined,
        chapters: { name: "Houston" },
      },
    ];
    const statuses = {
      m1: { suspended: true, blocked: false },
      m2: { suspended: false, blocked: true },
    };

    expect(filterMembers(members, "", "all", "all", "", "")).toHaveLength(3);
    expect(filterMembers(members, "aarav", "all", "all", "", "")).toHaveLength(1);
    expect(filterMembers(members, "houston", "all", "all", "", "")).toHaveLength(1);
    expect(filterMembers(members, "", "2", "all", "", "")).toHaveLength(1);
    expect(filterMembers(members, "", "", "complete", "", "")).toHaveLength(2);
    expect(filterMembers(members, "", "", "pending", "", "")).toHaveLength(1);
    expect(filterMembers(members, "", "", "suspended", "", "", statuses).map((m) => m.id)).toEqual(["m1"]);
    expect(filterMembers(members, "", "", "blocked", "", "", statuses).map((m) => m.id)).toEqual(["m2"]);
    expect(filterMembers(members, "", "", "all", "2026-02-01", "").map((m) => m.id)).toEqual(["m2"]);
    expect(filterMembers(members, "", "", "all", "", "2026-02-01").map((m) => m.id)).toEqual(["m1"]);
  });
});
