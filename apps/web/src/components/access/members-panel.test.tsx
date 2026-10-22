import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Member } from "@hindsight-os/shared";
import { api, company } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { MembersPanel } from "./members-panel";

const COMPANY_ID = company().id;

const member = (overrides: Partial<Member> = {}): Member => ({
  userId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f11",
  slug: "dana",
  displayName: "Dana Reed",
  email: "dana@example.com",
  avatarSeed: "dana",
  title: "",
  role: "member",
  grants: [],
  archivedAt: null,
  createdAt: "2026-10-01T00:00:00.000Z",
  ...overrides,
});

const listing = (items: Member[]) => [{ path: api(`/companies/${COMPANY_ID}/members`), body: { items } }];

describe("MembersPanel", () => {
  it("shows who is here and what their role is", async () => {
    mockFetch(listing([member(), member({ userId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f12", slug: "chris", displayName: "Chris", email: "chris@example.com", role: "owner" })]));
    renderWithProviders(<MembersPanel companyId={COMPANY_ID} />);
    expect(await screen.findByText("Dana Reed")).toBeInTheDocument();
    expect(screen.getByText("Chris")).toBeInTheDocument();
  });

  it("changes a role through the one control that does it", async () => {
    const calls = mockFetch([
      ...listing([member()]),
      { method: "PATCH", path: new RegExp(`/members/`), body: { items: [member({ role: "operator" })] } },
    ]);
    renderWithProviders(<MembersPanel companyId={COMPANY_ID} />);
    await userEvent.click(await screen.findByRole("combobox", { name: "Role for Dana Reed" }));
    await userEvent.click(await screen.findByRole("option", { name: "Operator" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH" && (call.body as { role?: string })?.role === "operator")).toBe(true));
  });

  /**
   * A grant adds one capability to a role. Offering a checkbox for something the role already carries would be
   * a control that does nothing, and unticking it would imply a denial this system deliberately does not have.
   */
  it("offers only the capabilities the role does not already carry", async () => {
    mockFetch(listing([member({ role: "owner" })]));
    renderWithProviders(<MembersPanel companyId={COMPANY_ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Grants" }));
    // An owner has everything, so there is nothing left to grant.
    expect(screen.queryByLabelText("secrets:write")).toBeNull();
  });

  it("grants one capability to a member without changing their role", async () => {
    const calls = mockFetch([
      ...listing([member({ role: "member" })]),
      { method: "PATCH", path: /\/grants$/, body: { items: [member({ grants: ["secrets:write"] })] } },
    ]);
    renderWithProviders(<MembersPanel companyId={COMPANY_ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Grants" }));
    await userEvent.click(screen.getByLabelText("secrets:write"));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/grants") && (call.body as { grants?: string[] })?.grants?.includes("secrets:write"))).toBe(true));
  });

  it("says how many extra grants somebody carries, so a role does not read as the whole answer", async () => {
    mockFetch(listing([member({ grants: ["secrets:write", "tools:configure"] })]));
    renderWithProviders(<MembersPanel companyId={COMPANY_ID} />);
    const row = (await screen.findByText("Dana Reed")).closest("div")?.parentElement as HTMLElement;
    expect(within(row).getByText("2 extra")).toBeInTheDocument();
  });
});
