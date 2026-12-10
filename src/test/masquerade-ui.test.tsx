import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "@/test/helpers/render-app";
import { MasqueradeBanner } from "@/components/MasqueradeBanner";
import MembersTab from "@/components/admin/MembersTab";
import { supabase } from "@/integrations/supabase/client";

const MEMBER_ID = "m-1";
const USER_ID = "b0000009-cafe-0000-0000-000000000009";

const member = {
  id: MEMBER_ID,
  user_id: USER_ID,
  first_name: "Rina",
  last_name: "Shah",
  verification_level: 1,
  onboarding_completed: true,
  chapter_id: "ch-1",
  created_at: "2026-03-20T10:00:00Z",
  chapters: { name: "Ahmedabad" },
};

function chain(data: unknown = []) {
  const result = { data, error: null, count: Array.isArray(data) ? data.length : 0 };
  const query: Record<string, unknown> = {
    select: () => query,
    eq: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: () => Promise.resolve(result),
    then: (resolve: (value: unknown) => void) => Promise.resolve(result).then(resolve),
  };
  return query;
}

function mockMemberReads() {
  vi.spyOn(supabase, "from").mockImplementation(() => chain([]) as never);
  vi.spyOn(supabase, "rpc").mockImplementation(() => Promise.resolve({ data: [], error: null }) as never);
}

describe("MasqueradeBanner", () => {
  it("shows who the admin is acting as and switches back", () => {
    const onSwitchBack = vi.fn();
    renderApp(
      <MasqueradeBanner targetLabel="  Rina Shah  " onSwitchBack={onSwitchBack} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "You are acting as Rina Shah. Changes are saved as this member.",
    );
    const button = screen.getByRole("button", { name: "Switch back to admin" });
    expect(button.className).toMatch(/min-h-11/);
    fireEvent.click(button);
    expect(onSwitchBack).toHaveBeenCalledOnce();
  });

  it("disables switch-back while it is pending and shows an error", () => {
    renderApp(
      <MasqueradeBanner
        targetLabel=""
        onSwitchBack={vi.fn()}
        pending
        error="Could not switch back"
      />,
    );
    expect(screen.getByRole("button", { name: "Switch back to admin" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not switch back");
    expect(screen.getByRole("status")).toHaveTextContent("this member");
  });
});

describe("MembersTab masquerade controls", () => {
  beforeEach(() => {
    mockMemberReads();
  });

  it("offers act-as to a Global Admin and confirms before swapping", async () => {
    const onMasquerade = vi.fn(async () => ({ error: null }));
    renderApp(
      <MembersTab
        members={[member]}
        myChapterId={null}
        isGlobalAdmin
        onMasquerade={onMasquerade}
      />,
    );

    expect(screen.getByLabelText("Act as user ID")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Member admin actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Act as this member" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/You will act as Rina Shah/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Act as this member" }));
    await waitFor(() => {
      expect(onMasquerade).toHaveBeenCalledWith(USER_ID, "Rina Shah");
    });
  });

  it("accepts a raw user id and rejects an invalid one", async () => {
    const onMasquerade = vi.fn(async () => ({ error: new Error("That user was not found.") }));
    renderApp(
      <MembersTab
        members={[member]}
        myChapterId={null}
        isGlobalAdmin
        onMasquerade={onMasquerade}
      />,
    );

    fireEvent.change(screen.getByLabelText("Act as user ID"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Act as user" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid user id.");
    expect(onMasquerade).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Act as user ID"), { target: { value: USER_ID } });
    fireEvent.click(screen.getByRole("button", { name: "Act as user" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Act as this member" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That user was not found.");
    expect(onMasquerade).toHaveBeenCalledWith(USER_ID, USER_ID);
  });

  it("hides act-as for chapter admins and while a masquerade is already active", () => {
    const onMasquerade = vi.fn(async () => ({ error: null }));
    const { rerender } = renderApp(
      <MembersTab
        members={[member]}
        myChapterId="ch-1"
        isGlobalAdmin={false}
        onMasquerade={onMasquerade}
      />,
    );
    expect(screen.queryByLabelText("Act as user ID")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Member admin actions" })).not.toBeInTheDocument();

    rerender(
      <MembersTab
        members={[{ ...member, user_id: "" }]}
        myChapterId={null}
        isGlobalAdmin
        masqueradeActive
        onMasquerade={onMasquerade}
      />,
    );
    expect(screen.queryByLabelText("Act as user ID")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Member admin actions" }));
    expect(screen.queryByRole("button", { name: "Act as this member" })).not.toBeInTheDocument();
  });
});
