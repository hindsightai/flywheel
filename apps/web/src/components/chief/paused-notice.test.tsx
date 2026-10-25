import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Agent } from "@hindsight-os/shared";
import { agent, api, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { PausedNotice } from "./paused-notice";

const aChief = (over: Partial<Agent> = {}): Agent => agent({ name: "Chief", title: "Chief of Staff", role: "chief_of_staff", status: "paused", pauseReason: "manual", ...over });

const show = (chief = aChief()) => renderWithProviders(<PausedNotice companyId={ids.company} chief={chief} />);

describe("PausedNotice", () => {
  it("says she is paused and that nothing sent to her will be read", () => {
    show();
    const notice = screen.getByTestId("chief-paused");
    expect(notice).toHaveAttribute("data-reason", "manual");
    expect(notice).toHaveTextContent("Chief is paused.");
    expect(notice).toHaveTextContent("will not read anything you send");
  });

  it("says who stopped her when it was not the operator's hand", () => {
    show(aChief({ pauseReason: "budget" }));
    expect(screen.getByTestId("chief-paused")).toHaveAttribute("data-reason", "budget");
    expect(screen.getByTestId("chief-paused")).toHaveTextContent("budget ran out");
  });

  it("names the supervisor when the supervisor stopped her", () => {
    show(aChief({ pauseReason: "supervisor" }));
    expect(screen.getByTestId("chief-paused")).toHaveTextContent("supervisor stopped her");
  });

  // An agent paused before the reason was recorded still reads as a sentence rather than a blank.
  it("falls back to the plain sentence when no reason was recorded", () => {
    show(aChief({ pauseReason: null }));
    expect(screen.getByTestId("chief-paused")).toHaveAttribute("data-reason", "manual");
    expect(screen.getByTestId("chief-paused")).toHaveTextContent("will not read anything you send");
  });

  it("wakes her, which is the whole point of saying it", async () => {
    const calls = mockFetch([{ method: "POST", path: api(`/companies/${ids.company}/agents/${ids.cmo}/resume`), body: agent({ status: "active" }) }]);
    show();
    await userEvent.click(screen.getByRole("button", { name: "Wake her" }));
    await waitFor(() => expect(calls.filter((call) => call.url.endsWith("/resume"))).toHaveLength(1));
  });
});
