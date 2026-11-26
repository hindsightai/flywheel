import { screen } from "@testing-library/react";
import type { TaskAttachment } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CommentAttachments, TaskAttachments } from "../../../src/components/tasks/task-attachments";

const co = company();
const commentId = "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a90";
const attachment = (id: string, filename: string, contentType: string, comment: string | null): TaskAttachment => ({
  id,
  taskId: ids.task1,
  commentId: comment,
  asset: { id, filename, contentType, byteSize: 2048, createdBy: null, createdAt: "2026-11-19T03:35:00.000Z", url: `/api/v1/assets/${id}/content` },
});
const items = [
  attachment("0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a91", "am_michael.wav", "audio/wav", commentId),
  attachment("0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a92", "brief.pdf", "application/pdf", null),
];

describe("a task's files", () => {
  it("plays a sound where it is listed, and leaves every other file a download", async () => {
    mockFetch([{ path: api(`/companies/${ids.company}/tasks/${ids.task1}/attachments`), body: { items } }]);
    const { container } = renderWithProviders(<TaskAttachments companyId={ids.company} taskId={ids.task1} />, { company: co });
    expect(await screen.findByRole("link", { name: "am_michael.wav" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "brief.pdf" })).toBeInTheDocument();
    const players = container.querySelectorAll("audio");
    expect(players).toHaveLength(1);
    expect(players[0]).toHaveAttribute("src", "/api/v1/assets/0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a91/content");
  });

  it("shows under a comment only the files put there with it", async () => {
    mockFetch([{ path: api(`/companies/${ids.company}/tasks/${ids.task1}/attachments`), body: { items } }]);
    const { container } = renderWithProviders(<CommentAttachments companyId={ids.company} taskId={ids.task1} commentId={commentId} />, { company: co });
    expect(await screen.findByRole("link", { name: "am_michael.wav" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "brief.pdf" })).not.toBeInTheDocument();
    expect(container.querySelectorAll("audio")).toHaveLength(1);
  });
});
