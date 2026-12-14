import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Admin from "@/pages/Admin";

const TARGET_USER_ID = "b0000009-cafe-0000-0000-000000000009";

const authState = {
  user: { id: "admin-1", email: "global-admin@khadayataonline.com" } as { id: string; email: string } | null,
  loading: false,
  masquerade: { active: false } as
    | {
        active: true;
        adminUserId: string;
        targetUserId: string;
        targetLabel: string;
        masqueradeId: string;
      }
    | { active: false },
  startMasquerade: vi.fn(async () => ({ error: null as Error | null })),
};

const rolesState = {
  isAnyAdmin: true,
  roles: ["Global Admin"] as string[],
  isLoading: false,
  isGlobalAdmin: true,
  isChapterAdmin: false,
  myChapterId: null as string | null,
  isDataSteward: false,
  isDirectoryManager: false,
  isEventManager: false,
  isFinanceAdmin: false,
  isPublisher: false,
  isModerator: false,
};

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => authState,
}));

vi.mock("@/hooks/useRoles", () => ({
  useRoles: () => rolesState,
  usePermissions: () => ({
    canVerifyMembers: true,
    canInviteMembers: true,
  }),
}));

vi.mock("@/components/AppLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/admin/AdminStats", () => ({ default: () => null }));
vi.mock("@/components/admin/MembersTab", () => ({
  default: ({
    onMasquerade,
  }: {
    onMasquerade?: (userId: string, label: string) => Promise<{ error: Error | null }>;
  }) => (
    <div>
      {onMasquerade && (
        <button
          type="button"
          onClick={() => void onMasquerade(TARGET_USER_ID, "Rina Shah")}
        >
          Trigger Masquerade
        </button>
      )}
    </div>
  ),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      const result = { data: [], error: null };
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        or: () => q,
        order: () => q,
        limit: () => q,
        then: (resolve: (value: unknown) => void) => Promise.resolve(result).then(resolve),
      };
      return q;
    },
  },
}));

function renderAdmin(initialPath = "/admin?tab=members") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/admin" element={<Admin />} />
          <Route path="/dashboard" element={<div>Member Dashboard</div>} />
          <Route path="/auth" element={<div>Auth Page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Admin masquerade redirect", () => {
  beforeEach(() => {
    authState.user = { id: "admin-1", email: "global-admin@khadayataonline.com" };
    authState.loading = false;
    authState.masquerade = { active: false };
    authState.startMasquerade.mockReset();
    authState.startMasquerade.mockResolvedValue({ error: null });

    rolesState.isAnyAdmin = true;
    rolesState.roles = ["Global Admin"];
    rolesState.isLoading = false;
    rolesState.isGlobalAdmin = true;
    rolesState.isChapterAdmin = false;
  });

  it("navigates to /dashboard after starting masquerade from MembersTab", async () => {
    renderAdmin("/admin?tab=members");
    fireEvent.click(await screen.findByRole("button", { name: "Trigger Masquerade" }));
    await waitFor(() => {
      expect(authState.startMasquerade).toHaveBeenCalledWith(TARGET_USER_ID, "Rina Shah");
    });
    expect(await screen.findByText("Member Dashboard")).toBeInTheDocument();
  });

  it("redirects to /dashboard instead of showing Access Denied when masquerading as a non-admin member", async () => {
    authState.user = { id: TARGET_USER_ID, email: "rina@example.com" };
    authState.masquerade = {
      active: true,
      adminUserId: "admin-1",
      targetUserId: TARGET_USER_ID,
      targetLabel: "Rina Shah",
      masqueradeId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    };
    rolesState.isAnyAdmin = false;
    rolesState.roles = [];
    rolesState.isGlobalAdmin = false;

    renderAdmin("/admin?tab=members");
    expect(await screen.findByText("Member Dashboard")).toBeInTheDocument();
    expect(screen.queryByText("Access Denied")).not.toBeInTheDocument();
  });

  it("redirects a non-admin user who is not masquerading to /dashboard", async () => {
    authState.user = { id: TARGET_USER_ID, email: "rina@example.com" };
    authState.masquerade = { active: false };
    rolesState.isAnyAdmin = false;
    rolesState.roles = [];
    rolesState.isGlobalAdmin = false;

    renderAdmin("/admin?tab=members");
    expect(await screen.findByText("Member Dashboard")).toBeInTheDocument();
    expect(screen.queryByText("Access Denied")).not.toBeInTheDocument();
  });
});
