import { type ReactNode } from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockUseAuth = vi.fn();
const mockUseMember = vi.fn();
const mockProfileState = {
  data: null as Record<string, unknown> | null,
};

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock("@/hooks/useMember", () => ({
  useMember: () => mockUseMember(),
}));

vi.mock("@/components/AppLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <div data-testid="app-layout">{children}</div>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () =>
          Promise.resolve({
            data: table === "matrimonial_profiles" ? mockProfileState.data : null,
            error: null,
          }),
        then: (resolve: (v: unknown) => void) =>
          Promise.resolve({ data: [], error: null }).then(resolve),
      };
      return chain;
    },
    functions: {
      invoke: vi.fn(),
    },
  },
}));

import MatrimonialProfileDetail from "@/pages/MatrimonialProfileDetail";

const PROFILE_ID = "d1b46e30-ce3b-45f7-92b2-5fe92343ac8f";

function renderDetailRoute(queryClient?: QueryClient) {
  const qc =
    queryClient ??
    new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

  const buildUi = () => (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/matrimonial/${PROFILE_ID}`]}>
        <Routes>
          <Route path="/matrimonial/:id" element={<MatrimonialProfileDetail />} />
          <Route path="/auth" element={<div data-testid="auth-page">Auth Page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );

  return { qc, buildUi, ...render(buildUi()) };
}

describe("MatrimonialProfileDetail hook ordering (Sentry 7880547674)", () => {
  beforeEach(() => {
    mockUseMember.mockReturnValue({ member: null });
    mockProfileState.data = null;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("redirects unauthenticated user from loading=true to loading=false without React error #300", () => {
    mockUseAuth.mockReturnValue({ user: null, loading: true });
    const { rerender, buildUi } = renderDetailRoute();

    mockUseAuth.mockReturnValue({ user: null, loading: false });
    expect(() => rerender(buildUi())).not.toThrow();

    expect(screen.getByTestId("auth-page")).toBeInTheDocument();
  });

  it("resets imgError when resolved primary photo URL changes for a signed-in user", async () => {
    mockUseAuth.mockReturnValue({
      user: { id: "user-1", email: "viewer@example.com" },
      loading: false,
    });

    mockProfileState.data = {
      id: PROFILE_ID,
      member_id: "member-profile-1",
      photos: ["https://example.com/broken-photo.jpg"],
      verified: true,
      visibility: "members",
      preferences: {},
      created_at: "2026-12-01T00:00:00Z",
      member: {
        id: "member-profile-1",
        global_id: "KHD-USATXFW-26-000001-1",
        first_name: "Aarav",
        last_name: "Shah",
        gender: "Male",
        dob: "1996-05-10",
        photo_url: "https://example.com/broken-photo.jpg",
        updated_at: "2026-12-01T00:00:00Z",
        social_links: {},
        chapters: { name: "Dallas" },
      },
    };

    const { qc } = renderDetailRoute();

    const firstImg = await screen.findByAltText("Aarav Shah");
    expect(firstImg).toHaveAttribute("src", "https://example.com/broken-photo.jpg");

    fireEvent.error(firstImg);

    await waitFor(() => {
      expect(screen.queryByAltText("Aarav Shah")).not.toBeInTheDocument();
    });

    mockProfileState.data = {
      ...mockProfileState.data,
      photos: ["https://example.com/fixed-photo.jpg"],
      member: {
        ...(mockProfileState.data.member as Record<string, unknown>),
        photo_url: "https://example.com/fixed-photo.jpg",
      },
    };

    await qc.invalidateQueries({ queryKey: ["matrimonial-profile-detail", PROFILE_ID] });

    const updatedImg = await screen.findByAltText("Aarav Shah");
    expect(updatedImg).toHaveAttribute("src", "https://example.com/fixed-photo.jpg");
  });
});
