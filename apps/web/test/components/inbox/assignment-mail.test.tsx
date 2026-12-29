import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@test/render";
import { AssignmentReplyOption, DeliveredResult } from "@/components/inbox/assignment-mail";

jest.mock("@/lib/api/artifacts", () => ({
  useArtifact: (_: string, id: string | null) => ({ data: id ? { asset: { contentType: "video/mp4", url: "/cut" } } : null }),
}));

it("keeps the discussion choice in the reply form", async () => {
  const { rerender } = renderWithProviders(<AssignmentReplyOption action="pause" />);
  const option = screen.getByRole("checkbox", { name: /pause/i });
  expect(option).toBeChecked();
  expect(option).toHaveAttribute("value", "pause");
  await userEvent.click(option);
  expect(option).not.toBeChecked();
  rerender(<AssignmentReplyOption action="resume" />);
  expect(screen.getByRole("checkbox", { name: /resume/i })).not.toBeChecked();
});

it("opens the exact delivered revisions and plays the attached media", () => {
  const item = { title: "Field guide", workProductId: "work", revisionId: "rev", mediaArtifactId: null };
  renderWithProviders(<><DeliveredResult slug="org" companyId="c" item={item} />
    <DeliveredResult slug="org" companyId="c" item={{ ...item, title: "Demo", mediaArtifactId: "file" }} /></>);
  expect(screen.getByRole("link", { name: "Field guide" }).getAttribute("href")).toContain("/c/org/work/work?revision=rev");
  expect(screen.getByTestId("deliverable-video")).toHaveAttribute("controls");
});
