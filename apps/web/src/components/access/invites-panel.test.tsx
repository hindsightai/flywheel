import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Invite } from "@hindsight-os/shared";
import { api, company } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { InvitesPanel } from "./invites-panel";

const COMPANY_ID = company().id;

const invite = (overrides: Partial<Invite> = {}): Invite => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f21",
  companyId: COMPANY_ID,
  type: "company_join",
  email: "new@example.com",
  role: "member",
  expiresAt: "2099-01-01T00:00:00.000Z",
  acceptedAt: null,
  acceptedByUserId: null,
  revokedAt: null,
  createdByUserId: null,
  createdAt: "2026-10-01T00:00:00.000Z",
  ...overrides,
});

const listing = (items: Invite[]) => [{ path: api(`/companies/${COMPANY_ID}/invites`), body: { items } }];

describe("InvitesPanel", () => {
  /**
   * The token comes back once, on create, and is in no listing. So the link is held in component state and
   * labelled as the only time it will be shown — anything else would mean keeping it readable on the server.
   */
  it("shows the link once, and says so", async () => {
    mockFetch([
      ...listing([]),
      { method: "POST", path: api(`/companies/${COMPANY_ID}/invites`), status: 201, body: { invite: invite(), token: "abc", url: "http://localhost:8888/invites/abc" } },
    ]);
    renderWithProviders(<InvitesPanel companyId={COMPANY_ID} />);
    await userEvent.type(await screen.findByLabelText("Email"), "new@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Invite" }));
    expect(await screen.findByText("Copy this link now. It is not shown again.")).toBeInTheDocument();
    expect(screen.getByText("http://localhost:8888/invites/abc")).toBeInTheDocument();
  });

  it("invites without an address, for a link handed over in person", async () => {
    const calls = mockFetch([
      ...listing([]),
      { method: "POST", path: api(`/companies/${COMPANY_ID}/invites`), status: 201, body: { invite: invite({ email: null }), token: "abc", url: "u" } },
    ]);
    renderWithProviders(<InvitesPanel companyId={COMPANY_ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Invite" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const sent = calls.find((call) => call.method === "POST")?.body as Record<string, unknown>;
    expect(sent).not.toHaveProperty("email");
  });

  it("tells an accepted invitation from a withdrawn one from an expired one", async () => {
    mockFetch(
      listing([
        invite({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f21", acceptedAt: "2026-10-02T00:00:00.000Z" }),
        invite({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f22", revokedAt: "2026-10-02T00:00:00.000Z" }),
        invite({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f23", expiresAt: "2020-01-01T00:00:00.000Z" }),
        invite({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f24" }),
      ]),
    );
    renderWithProviders(<InvitesPanel companyId={COMPANY_ID} />);
    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.getByText("Withdrawn")).toBeInTheDocument();
    expect(screen.getByText("Expired")).toBeInTheDocument();
    expect(screen.getByText("Outstanding")).toBeInTheDocument();
    // Only the one that can still be used offers the control that stops it.
    expect(screen.getAllByRole("button", { name: "Withdraw" })).toHaveLength(1);
  });
});
