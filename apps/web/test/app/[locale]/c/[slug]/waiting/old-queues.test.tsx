import { redirect } from "@/i18n/navigation";
import ApprovalsPage from "../../../../../../src/app/[locale]/c/[slug]/approvals/page";
import DecisionsPage from "../../../../../../src/app/[locale]/c/[slug]/decisions/page";
import InboxPage from "../../../../../../src/app/[locale]/c/[slug]/inbox/page";

const params = Promise.resolve({ locale: "en", slug: "acme" });

/** Waiting on you is the one list. The old addresses open it. */
describe("the old queue addresses", () => {
  it.each([
    ["inbox", InboxPage],
    ["approvals", ApprovalsPage],
    ["decisions", DecisionsPage],
  ])("/c/acme/%s opens Waiting on you", async (_, Page) => {
    await Page({ params });
    expect(redirect).toHaveBeenLastCalledWith({ href: "/c/acme/waiting", locale: "en" });
  });
});
