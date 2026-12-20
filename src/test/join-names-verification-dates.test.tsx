import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import fs from "node:fs";
import path from "node:path";

const mockSignUp = vi.fn();
const mockSignIn = vi.fn();
const mockToast = vi.fn();
const mockSupabaseFrom = vi.fn();
const mockSupabaseRpc = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (...args: unknown[]) => mockSupabaseFrom(...args),
    rpc: (...args: unknown[]) => mockSupabaseRpc(...args),
    auth: {
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      signUp: vi.fn(),
    },
    functions: { invoke: vi.fn().mockResolvedValue({ data: {}, error: null }) },
  },
}));

let mockAuthUser: { id: string } | null = null;

vi.mock("@/contexts/AuthContext", async () => {
  const actual = await vi.importActual<typeof import("@/contexts/AuthContext")>("@/contexts/AuthContext");
  return {
    ...actual,
    useAuth: () => ({
      user: mockAuthUser,
      session: null,
      loading: false,
      pendingAdminOtp: false,
      signUp: mockSignUp,
      signIn: mockSignIn,
      verifyAdminOtp: vi.fn(),
      resendAdminOtp: vi.fn(),
      cancelAdminOtp: vi.fn(),
      signOut: vi.fn(),
      masquerade: { active: false },
      startMasquerade: vi.fn(),
      stopMasquerade: vi.fn(),
      abandonMasquerade: vi.fn(),
    }),
  };
});

vi.mock("@/hooks/useMember", () => ({
  useMember: () => ({ member: { id: "admin-1" }, loading: false }),
}));

vi.mock("@/hooks/useChapter", () => ({
  useTotalMemberCount: () => ({ data: 100 }),
  useTotalChapterCount: () => ({ data: 10 }),
  useTotalCountryCount: () => ({ data: 5 }),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("@/components/PublicLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/SEOMeta", () => ({
  default: () => null,
}));

import Auth from "@/pages/Auth";
import VerificationDashboard from "@/components/admin/VerificationDashboard";

function createQueryWrapper(initialEntries?: string[]) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe("Join form First Name & Last Name (TDD)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthUser = null;
    mockSignUp.mockResolvedValue({ error: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ allowed: true }),
      }),
    );
  });

  it("hides First Name and Last Name on Sign In and shows them on Join (Sign Up)", () => {
    const Wrapper = createQueryWrapper();
    render(<Auth />, { wrapper: Wrapper });

    expect(screen.queryByLabelText(/First Name/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Last Name/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Sign up free/i }));

    expect(screen.getByLabelText(/First Name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Last Name/i)).toBeInTheDocument();
  });

  it("opens directly in Sign Up mode with First Name and Last Name when visiting /auth?mode=signup", () => {
    const Wrapper = createQueryWrapper(["/auth?mode=signup"]);
    render(<Auth />, { wrapper: Wrapper });

    expect(screen.getByLabelText(/First Name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Last Name/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create Account/i })).toBeInTheDocument();
  });

  it("links Join Free buttons in PublicLayout and Index to /auth?mode=signup", () => {
    const publicLayoutSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/PublicLayout.tsx"),
      "utf8",
    );
    const indexSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/pages/Index.tsx"),
      "utf8",
    );
    expect(publicLayoutSrc).toMatch(/to="\/auth\?mode=signup"[\s\S]{0,600}?Join Free/);
    expect(indexSrc).toMatch(/to="\/auth\?mode=signup"[\s\S]{0,600}?Join Free/);
  });

  it("blocks Sign Up when First Name or Last Name is blank", async () => {
    const Wrapper = createQueryWrapper();
    render(<Auth />, { wrapper: Wrapper });

    fireEvent.click(screen.getByRole("button", { name: /Sign up free/i }));
    fireEvent.change(screen.getByLabelText(/First Name/i), { target: { value: "   " } });
    fireEvent.change(screen.getByLabelText(/Last Name/i), { target: { value: "Shah" } });
    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: "vraj@example.com" } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: "secret123" } });

    const form = screen.getByRole("button", { name: /Create Account/i }).closest("form")!;
    fireEvent.submit(form);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Invalid name",
          variant: "destructive",
        }),
      );
    });
    expect(mockSignUp).not.toHaveBeenCalled();
  });

  it("passes trimmed firstName and lastName to signUp on valid Join submission", async () => {
    const Wrapper = createQueryWrapper();
    render(<Auth />, { wrapper: Wrapper });

    fireEvent.click(screen.getByRole("button", { name: /Sign up free/i }));
    fireEvent.change(screen.getByLabelText(/First Name/i), { target: { value: "  Vraj  " } });
    fireEvent.change(screen.getByLabelText(/Last Name/i), { target: { value: "  Shah  " } });
    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: "Vraj@Example.com" } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: "secret123" } });

    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    await waitFor(() => {
      expect(mockSignUp).toHaveBeenCalledWith("vraj@example.com", "secret123", {
        firstName: "Vraj",
        lastName: "Shah",
      });
    });
  });
});

describe("VerificationDashboard joined date & last sign-in (TDD)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthUser = { id: "admin-user-1" };

    mockSupabaseFrom.mockImplementation((table: string) => {
      const payload =
        table === "members"
          ? {
              data: [
                {
                  id: "m-1",
                  first_name: "Vraj",
                  last_name: "Shah",
                  verification_level: 0,
                  chapter_id: "ch-1",
                  created_at: "2026-08-01T12:00:00.000Z",
                },
                {
                  id: "m-2",
                  first_name: "",
                  last_name: "",
                  verification_level: 0,
                  chapter_id: "ch-1",
                  created_at: "2026-12-10T12:00:00.000Z",
                },
              ],
              error: null,
            }
          : { data: [], error: null };
      const chain: Record<string, unknown> = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(payload).then(resolve),
      };
      return chain;
    });

    mockSupabaseRpc.mockImplementation((fnName: string) => {
      if (fnName === "get_member_emails") {
        return Promise.resolve({
          data: [
            { member_id: "m-1", email: "vraj@example.com", email_confirmed_at: "2026-08-01T12:05:00Z" },
            { member_id: "m-2", email: "pending@example.com", email_confirmed_at: null },
          ],
          error: null,
        });
      }
      if (fnName === "get_member_last_sign_in") {
        return Promise.resolve({
          data: [
            { member_id: "m-1", last_sign_in_at: "2026-12-14T21:46:00.000Z" },
            { member_id: "m-2", last_sign_in_at: null },
          ],
          error: null,
        });
      }
      return Promise.resolve({ data: [], error: null });
    });
  });

  it("displays Joined date and Last sign-in status for Global Admin on pending onboarding rows", async () => {
    const Wrapper = createQueryWrapper();
    render(
      <VerificationDashboard myChapterId={null} isGlobalAdmin={true} canSendReminders={true} />,
      { wrapper: Wrapper },
    );

    expect(await screen.findByText(/Joined 01 Aug 2026/i)).toBeInTheDocument();
    expect(await screen.findByText(/Joined 10 Dec 2026/i)).toBeInTheDocument();
    expect(await screen.findByText(/Last sign-in: Never/i)).toBeInTheDocument();
    expect(await screen.findByText(/Last sign-in: .*Dec 2026/i)).toBeInTheDocument();
  });

  it("displays Joined date for Chapter Admin without calling get_member_last_sign_in", async () => {
    const Wrapper = createQueryWrapper();
    render(
      <VerificationDashboard myChapterId="ch-1" isGlobalAdmin={false} canSendReminders={true} />,
      { wrapper: Wrapper },
    );

    expect(await screen.findByText(/Joined 01 Aug 2026/i)).toBeInTheDocument();
    expect(mockSupabaseRpc).not.toHaveBeenCalledWith("get_member_last_sign_in");
  });

  it("handles get_member_last_sign_in RPC error gracefully", async () => {
    mockSupabaseRpc.mockImplementation((fnName: string) => {
      if (fnName === "get_member_last_sign_in") {
        return Promise.resolve({ data: null, error: new Error("rpc failed") });
      }
      return Promise.resolve({ data: [], error: null });
    });

    const Wrapper = createQueryWrapper();
    render(
      <VerificationDashboard myChapterId={null} isGlobalAdmin={true} canSendReminders={true} />,
      { wrapper: Wrapper },
    );

    expect(await screen.findByText(/Joined 01 Aug 2026/i)).toBeInTheDocument();
    expect(screen.queryByText(/Last sign-in:/i)).not.toBeInTheDocument();
  });
});
