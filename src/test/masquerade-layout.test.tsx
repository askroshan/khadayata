import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AppLayout from "@/components/AppLayout";

const USER_ID = "b0000009-cafe-0000-0000-000000000009";

const layoutAuth = {
  user: { id: "admin-1", email: "global-admin@khadayataonline.com" },
  signOut: vi.fn(async () => {}),
  masquerade: {
    active: true,
    adminUserId: "admin-1",
    targetUserId: USER_ID,
    targetLabel: "Rina Shah",
    masqueradeId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  } as
    | {
        active: true;
        adminUserId: string;
        targetUserId: string;
        targetLabel: string;
        masqueradeId: string;
      }
    | { active: false },
  stopMasquerade: vi.fn(async () => ({ error: null as Error | null })),
  abandonMasquerade: vi.fn(async () => {}),
};

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => layoutAuth,
}));

vi.mock("@/hooks/useRoles", () => ({
  useRoles: () => ({
    isAnyAdmin: true,
    isGlobalAdmin: true,
    isLoading: false,
    roles: ["Global Admin"],
  }),
}));

vi.mock("@/hooks/useMember", () => ({
  useMember: () => ({ member: null, isLoading: false }),
}));

vi.mock("@/components/NotificationsPanel", () => ({
  NotificationsPanel: () => null,
}));

vi.mock("@/components/ProfileCompletionInterstitial", () => ({
  ProfileCompletionInterstitial: () => null,
}));

vi.mock("@/components/EngagementCtaBar", () => ({
  EngagementCtaBar: () => null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => Promise.resolve({ data: [], error: null }),
    }),
  },
}));

function renderLayout() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AppLayout title="Admin">
          <p>Admin body</p>
        </AppLayout>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AppLayout masquerade banner", () => {
  beforeEach(() => {
    layoutAuth.masquerade = {
      active: true,
      adminUserId: "admin-1",
      targetUserId: USER_ID,
      targetLabel: "Rina Shah",
      masqueradeId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    };
    layoutAuth.stopMasquerade.mockReset();
    layoutAuth.stopMasquerade.mockResolvedValue({ error: null });
    layoutAuth.abandonMasquerade.mockClear();
  });

  it("renders switch-back in the signed-in shell and closes leftover sessions for an admin", async () => {
    const view = renderLayout();
    expect(screen.getByRole("status")).toHaveTextContent("Rina Shah");
    fireEvent.click(screen.getByRole("button", { name: "Switch back to admin" }));
    await waitFor(() => expect(layoutAuth.stopMasquerade).toHaveBeenCalledOnce());
    expect(layoutAuth.abandonMasquerade).not.toHaveBeenCalled();

    layoutAuth.masquerade = { active: false };
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AppLayout title="Admin">
            <p>Admin body</p>
          </AppLayout>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(layoutAuth.abandonMasquerade).toHaveBeenCalledOnce());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows a switch-back failure without leaving the banner", async () => {
    layoutAuth.stopMasquerade.mockResolvedValue({ error: new Error("expired refresh") });
    renderLayout();
    fireEvent.click(screen.getByRole("button", { name: "Switch back to admin" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("expired refresh");
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});
