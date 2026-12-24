import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WorkProductDetail } from "@hindsightai/shared";
import { stageIds } from "@/components/pipelines/test-fixtures";
import { api, artifact, company, documentDetail, documentRow, ids, me, revision } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { approvalId, deliverableTaskId, sendOutRequest, teamRoutes, videoArtifact } from "@/components/teams/test-fixtures";
import { publishedOutcome, workProductDetail, workProductIds, workTask } from "../../../src/components/work-products/test-fixtures";
import { WorkProductPage } from "../../../src/components/work-products/work-product-page";

const detailPath = api(`/companies/${ids.company}/work-products/${workProductIds.first}`);

const render = (detail: WorkProductDetail = workProductDetail(), extra: Parameters<typeof mockFetch>[0] = [], read = false) => {
  const calls = mockFetch([
    { path: api("/me"), body: me() },
    { path: detailPath, body: detail },
    { method: "POST", path: `${detailPath}/move`, status: 200, body: detail },
    ...extra,
    { path: /\/interactions\/[^/]+\/document-review$/, body: { target: null } },
    ...teamRoutes(),
  ]);
  return { calls, ...renderWithProviders(<WorkProductPage readDocument={read} workProductId={workProductIds.first} />, { company: company() }) };
};

describe("WorkProductPage", () => {
  it("opens the latest completed document with history one click away", async () => {
    const id = workProductIds.third;
    const at = "2026-10-30T09:00:00.000Z";
    render({ ...workProductDetail(), closedAt: at,
      outcome: { ...publishedOutcome(at), status: "completed", revisionId: id },
      deliverable: { documentId: ids.document, title: "Field report", body: "Corrected findings.", format: "markdown",
        revisions: [{ id, number: 2, createdAt: at, author: null, taskId: null, note: null, mediaArtifactId: null, sameFileAs: null }] }
    }, [], true);
    expect(await screen.findByText("Corrected findings.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View work history" })).toHaveAttribute("href", "/c/acme/work/" + workProductIds.first);
    expect(screen.queryByTestId("stage-bar")).toBeNull();
  });
  it("names the type and the function, and marks the stages in the stage bar", async () => {
    render();
    expect(await screen.findByText("Short video · Example channel")).toBeInTheDocument();
    const bar = screen.getByTestId("stage-bar");
    expect([...bar.querySelectorAll("[data-step]")].map((step) => step.getAttribute("data-step"))).toEqual(["done", "current"]);
  });

  it("retains visits outside the activity page and names eligible routes separately at a custom fork", async () => {
    const base = workProductDetail();
    const [intake, bench, inspection] = base.stages;
    const alternate = { ...inspection!, id: ids.task3, name: "Replacement" };
    render({ ...base, activity: [], stages: [intake!, bench!, inspection!, alternate],
      stageVisits: [intake!, bench!, inspection!, bench!].map(stage => ({ stageId: stage.id, stageName: stage.name, enteredAt: null })),
      transitions: [...base.transitions, { fromStageId: bench!.id, toStageId: alternate.id }] });
    const bar = await screen.findByTestId("stage-bar");
    expect(within(bar).getAllByText("Working")).toHaveLength(1);
    expect(bar.querySelector('[aria-current="step"]')).toHaveTextContent("Working");
    expect(within(bar).queryByText("Replacement")).toBeNull();
    const options = screen.getByRole("list", { name: "Possible next stages" });
    expect(options).toHaveTextContent("Replacement");
    expect(options).toHaveTextContent("Done");
  });

  it("keeps a terminal stage named Published separate from confirmation on a custom workflow", async () => {
    const base = workProductDetail();
    const terminal = { ...base.stages.find(stage => stage.isTerminal)!, name: "Published" };
    render({ ...base, stage: terminal, stages: [terminal],
      stageVisits: [{ stageId: terminal.id, stageName: terminal.name, enteredAt: null }],
      activity: [{ ...base.activity[0]!, toStage: terminal }],
      tasks: { ...base.tasks, items: [workTask({ stageId: terminal.id })] },
      outcome: { open: true, status: "unverified", revisionId: null, completedAt: null,
        confirmedAt: null, confirmedBy: null, handedOverAt: null, scheduledFor: null,
        externalReference: null, publicationExpected: true, canConfirmPublication: false },
    });
    expect(await screen.findByTestId("stage-bar")).toHaveTextContent("Publication unconfirmed");
    expect(screen.getByTestId("task-groups")).toHaveTextContent("Publication unconfirmed");
    expect(screen.queryByText(/\bPublished\b/i)).toBeNull();
  });

  it.each(["day", "observed_by"] as const)("labels a release with %s time precision", async precision => {
    const base = workProductDetail();
    render({ ...base, workingNow: null, tasks: { ...base.tasks, items: [] }, outcome: {
      ...publishedOutcome("2026-06-02T00:00:00.000Z"), publicationTimePrecision: precision,
    } });
    const now = await screen.findByTestId("now-box");
    expect(now).toHaveTextContent(precision === "observed_by" ? "Confirmed by" : "2 Jun");
    if (precision === "day") expect(now).not.toHaveTextContent("12:00");
  });

  it("shows the verified draft destination and keeps the release distinct", async () => {
    const item = workProductDetail();
    render({ ...item, outcome: {
      open: true, status: "draft_uploaded", completedAt: null, confirmedAt: null, confirmedBy: null,
      revisionId: ids.task2, scheduledFor: null, handedOverAt: null, externalReference: "https://portal.example/drafts/7",
      publicationExpected: true, canConfirmPublication: false, delivery: {
        operation: "upload_draft", destination: "Client portal", account: "Reports", actor: "stage_owner",
        blocker: null, verifiedAt: "2026-12-12T12:00:00.000Z",
      },
    } });
    const box = await screen.findByTestId("now-box");
    expect(box).toHaveTextContent("Draft uploaded");
    expect(box).toHaveTextContent("Client portal");
    expect(box).toHaveTextContent("Reports");
    expect(box).not.toHaveTextContent("Published");
  });

  it("does not present research on a task as the first draft between runs", async () => {
    const base = workProductDetail();
    const task = base.tasks.items[0]!;
    render({ ...base, workingNow: null, outcome: {
      open: true, status: "unverified", delivery: null, revisionId: null, completedAt: null,
      confirmedAt: null, confirmedBy: null, handedOverAt: null, scheduledFor: null,
      externalReference: null, publicationExpected: true, canConfirmPublication: false,
    } }, [{
      path: api(`/companies/${ids.company}/documents?ownerKind=task&ownerId=${task.id}`),
      body: { items: [documentRow({ ownerId: task.id, title: "Interview notes" })] },
    }]);
    expect(await screen.findByText(/has not handed over/)).toBeVisible();
    expect(screen.queryByText("Interview notes")).toBeNull();
    expect(screen.getByRole("link", {name: new RegExp(task.identifier)})).toBeInTheDocument();
  });

  it("keeps the task link without repeating a shared title during preparation", async () => {
    const title = "Check the source material";
    render(workProductDetail({ title, workingNow: {
      agent: { id: ids.cmo, name: "Maya Chen" },
      task: { id: ids.task3, identifier: "MEDA-402", title },
      since: "2026-10-28T10:00:00.000Z",
    } }));
    expect(await screen.findByRole("link", { name: title })).toBeVisible();
    expect(screen.getAllByText(title)).toHaveLength(1);
  });

  it("leads with the active task pending the first draft and retains the management tools", async () => {
    const base = workProductDetail();
    render({ ...base, outcome:{open:true,status:"unverified",delivery:null,revisionId:null,completedAt:null,confirmedAt:null,
      confirmedBy:null,handedOverAt:null,scheduledFor:null,externalReference:null,publicationExpected:true,canConfirmPublication:false}, workingNow: {agent:{id:ids.cmo,name:"Maya Chen"},task:{id:ids.task3,identifier:"MEDA-402",title:"Write the script"},since:"2026-10-28T10:00:00.000Z"} });
    const history = await screen.findByText("Tasks and activity");
    expect(within(screen.getByTestId("now-box")).getByRole("link", { name:"Write the script" })).toHaveAttribute("href","/c/acme/tasks/MEDA-402");
    expect(screen.queryByText(/has not handed over/)).toBeNull();
    expect(screen.queryByText("No readings yet.")).toBeNull();
    expect(screen.queryByRole("button", {name:/Move to/})).not.toBeVisible();
    await userEvent.click(history);
    expect(screen.getByRole("button", {name:/Move to/})).toBeVisible();
  });

  it("says who works on it now", async () => {
    render(workProductDetail({ workingNow: { agent: { id: ids.cmo, name: "Maya Chen" }, task: { id: ids.task3, identifier: "MEDA-402", title: "Write the script" }, since: "2026-10-28T10:00:00.000Z" } }));
    expect(await screen.findByTestId("now-box")).toHaveTextContent("Maya Chen is working");
  });

  it("says it waits on you when no one works on it and a task waits on the person", async () => {
    const base = workProductDetail();
    render({ ...base, flags: { waitingOnYou: true, blocked: false, blockedReason: null }, tasks: { ...base.tasks, items: [workTask(), workTask({ id: ids.task2, identifier: "MEDA-403", title: "Approve the script", status: "in_review", stageId: stageIds.working, completedAt: null, waitsOnPerson: true })] } });
    expect(within(await screen.findByTestId("now-box")).getByText("It waits on you: Approve the script.")).toBeInTheDocument();
  });

  it("says who is blocked, why, and links the blocker", async () => {
    const base = workProductDetail();
    const reason = { code: "dependency" as const, params: { agent: "Researcher", blocker: "WORKPR-9" }, since: "2026-10-28T09:00:00.000Z" };
    render({
      ...base,
      flags: { waitingOnYou: false, blocked: true, blockedReason: reason },
      tasks: { ...base.tasks, items: [workTask(), workTask({ id: ids.task2, identifier: "MEDA-403", title: "What is agent memory? (Research)", status: "blocked", assignee: { kind: "agent", id: ids.cmo, name: "Researcher" }, stageId: stageIds.working, completedAt: null, blockedReason: reason })] },
    });
    const box = await screen.findByTestId("now-box");
    expect(within(box).getByText("Researcher is blocked on What is agent memory? (Research).")).toBeInTheDocument();
    expect(within(box).getByTestId("now-blocked-reason")).toHaveTextContent("Blocked by WORKPR-9 until it is done.");
    expect(within(box).getByRole("link", { name: "WORKPR-9" })).toHaveAttribute("href", "/c/acme/tasks/WORKPR-9");
    expect(within(box).getByRole("link", { name: "MEDA-403" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-403");
  });

  it("ends a sentence in one mark when the task title brings its own", async () => {
    const base = workProductDetail();
    render({ ...base, tasks: { ...base.tasks, items: [workTask(), workTask({ id: ids.task2, identifier: "MEDA-403", title: "Draft: Memory?", status: "blocked", assignee: null, stageId: stageIds.working, completedAt: null })] } });
    expect(within(await screen.findByTestId("now-box")).getByText("Draft: Memory? is blocked.")).toBeInTheDocument();
  });

  /** The Now box says where the work product goes next, from the type's stage edges. */
  it("says what comes next: the next stage, going out, or the owner's choice", async () => {
    render(workProductDetail({ stage: { id: stageIds.triage, key: "triage", name: "Triage", position: 0, isTerminal: false } }));
    expect(await screen.findByTestId("now-next")).toHaveTextContent("Next stage: Working");
  });

  it("says it goes out next from the stage before the last one, and says nothing next once it is out", async () => {
    const { unmount } = render();
    expect(await screen.findByTestId("now-next")).toHaveTextContent("Next: when its open tasks are done, it goes out.");
    unmount();
    render(workProductDetail({ sentOutAt: "2026-10-29T09:00:00.000Z" }));
    expect(await screen.findByTestId("now-box")).toBeInTheDocument();
    expect(screen.queryByTestId("now-next")).toBeNull();
  });

  it("loads an older work product’s chart on demand around its own latest reading", async () => {
    const detail = workProductDetail({ facts: [{ id: ids.task2, measureId: ids.task3, measureKey: "views", measureName: "Views", unit: "count", value: 900, readAt: "2024-10-30T10:00:00.000Z", taskId: null, hoursAfterSentOut: null, early: false }] });
    const path = api(`/companies/${ids.company}/business-functions/${detail.function.id}/progress?workProductId=${detail.id}&from=2023-11-01&to=2024-10-31`);
    const { calls } = render(detail, [{ path, body: { businessFunctionId: detail.function.id, from: "2023-11-01", to: "2024-10-31", choice: null, measures: [], changes: [], northStar: null, goals: [], hypotheses: [], nextStartsAt: null } }]);
    const history = await screen.findByText("Reading history");
    expect(calls.some(call => call.url === path)).toBe(false);
    await userEvent.click(history);
    await waitFor(() => expect(calls.some(call => call.url === path)).toBe(true));
  });

  it("groups the tasks under their stage, and a row opens the task page", async () => {
    render();
    const groups = await screen.findByTestId("task-groups");
    expect([...groups.querySelectorAll("[data-stage-group]")].map((group) => group.getAttribute("data-stage-group"))).toEqual([stageIds.triage, stageIds.working]);
    expect(within(groups).getByRole("link", { name: /MEDA-401/ })).toHaveAttribute("href", "/c/acme/tasks/MEDA-401");
  });

  it("lists what happened, newest first, with the task it was created from", async () => {
    render();
    const history = await screen.findByTestId("work-history");
    const rows = within(history).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Maya Chen moved it to Working.");
    expect(rows[1]).toHaveTextContent("It was created from task MEDA-400.");
  });

  it("shows the type's fields and the newest facts in the panel", async () => {
    render(workProductDetail({ fields: { car: "Ford Model T" }, facts: [{ id: ids.task2, measureId: ids.task3, measureKey: "views", measureName: "Views", unit: "count", value: 900, readAt: "2026-10-30T09:00:00.000Z", taskId: null, hoursAfterSentOut: null, early: false }] }));
    const panel = await screen.findByTestId("work-properties");
    expect(within(panel).getByText("Car")).toBeInTheDocument();
    expect(within(panel).getByText("Ford Model T")).toBeInTheDocument();
    expect(within(panel).getByText("900")).toBeInTheDocument();
    expect(within(panel).getByText("MEDA-400")).toHaveAttribute("href", "/c/acme/tasks/MEDA-400");
  });

  it("marks each reading with how long after the work went out it was taken, and says which ones are early", async () => {
    const reading = (id: string, value: number, hoursAfterSentOut: number, early: boolean) => ({ id, measureId: ids.task3, measureKey: "views", measureName: "Views", unit: "count" as const, value, readAt: new Date(Date.parse("2026-10-30T09:00:00.000Z") + hoursAfterSentOut * 3_600_000).toISOString(), taskId: null, hoursAfterSentOut, early });
    render(workProductDetail({ facts: [reading(ids.task2, 1500, 168, false), reading(ids.task1, 900, 72, true), reading(ids.task3, 300, 24, true)] }));
    const panel = await screen.findByTestId("work-properties");
    expect(within(panel).getAllByTestId("reading-mark").map((mark) => mark.textContent)).toEqual(["7 days after it went out", "Early reading, 3 days after it went out", "Early reading, 24 hours after it went out"]);
    expect(within(panel).getByText("1,500")).toBeInTheDocument();
    expect(within(panel).getByText("300")).toBeInTheDocument();
  });

  it("moves it to a later stage at once", async () => {
    const { calls } = render();
    await userEvent.click(await screen.findByRole("button", { name: /Move to/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Done/ }));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ stageId: stageIds.done });
  });

  it("asks for a note before it sends it back", async () => {
    const { calls } = render();
    await userEvent.click(await screen.findByRole("button", { name: /Move to/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Triage/ }));
    const send = await screen.findByRole("button", { name: "Send back" });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText("What must change"), "The hook is weak.");
    await userEvent.click(send);
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ stageId: stageIds.triage, note: "The hook is weak." });
  });

  it("stops it only with a reason, and sends the reason", async () => {
    const { calls } = render(workProductDetail(), [{ method: "POST", path: `${detailPath}/stop`, status: 200, body: workProductDetail() }]);
    await userEvent.click(await screen.findByRole("button", { name: /Move to/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Stop this work" }));
    const confirm = await screen.findByRole("button", { name: "Stop the work" });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Why the work stops"), "Our page already ranks 1.");
    await userEvent.click(confirm);
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/stop"))?.body).toEqual({ reason: "Our page already ranks 1." }));
  });

  it("shows a stopped work product as stopped in its stage, with the reason, and offers no move", async () => {
    const base = workProductDetail();
    const stoppedAt = "2026-11-20T00:20:00.000Z";
    const stopped: WorkProductDetail = {
      ...base,
      closedAt: stoppedAt,
      stopReason: "Our page already ranks 1.",
      activity: [{ id: ids.task3, kind: "closed", fromStage: { id: stageIds.working, name: "Working" }, toStage: null, actor: { kind: "user", id: ids.operator, name: "Dana" }, task: null, note: "Our page already ranks 1.", createdAt: stoppedAt }, ...base.activity],
    };
    render(stopped);
    const box = await screen.findByTestId("now-box");
    expect(within(box).getByText(/^Stopped on /)).toBeInTheDocument();
    expect(within(box).getByTestId("now-stop-reason")).toHaveTextContent("Our page already ranks 1.");
    expect(within(screen.getByTestId("work-history")).getByText("Dana stopped it in Working.")).toBeInTheDocument();
    const steps = [...screen.getByTestId("stage-bar").querySelectorAll("[data-step]")];
    expect(steps.map((step) => step.getAttribute("data-step"))).toEqual(["done", "current"]);
    expect(steps[1]).toHaveTextContent("stopped here");
    expect(screen.queryByRole("button", { name: /Move to/ })).toBeNull();
  });

  describe("the decision bar", () => {
    /** The Ford video's step that waits on the person, with the pending `approve` request that sends it out. */
    const held = () => {
      const base = workProductDetail();
      return { ...base, flags: { waitingOnYou: true, blocked: false, blockedReason: null }, tasks: { ...base.tasks, items: [workTask(), workTask({ id: deliverableTaskId, identifier: "MEDA-387", title: "Approve the video", status: "in_review", stageId: stageIds.working, completedAt: null, waitsOnPerson: true })] } };
    };
    const requestRoutes = [
      { path: api(`/companies/${ids.company}/tasks/${deliverableTaskId}/interactions`), body: { items: [sendOutRequest()] } },
      { method: "POST" as const, path: api(`/companies/${ids.company}/interactions/${approvalId}/accept`), body: sendOutRequest({ status: "accepted" }) },
      { method: "POST" as const, path: api(`/companies/${ids.company}/interactions/${approvalId}/request-change`), body: sendOutRequest({ status: "change_requested", changesRequested: 1 }) },
    ];

    it("shows nothing when no task waits on the person", async () => {
      render();
      expect(await screen.findByTestId("now-box")).toBeInTheDocument();
      expect(screen.queryByTestId("decision-bar")).toBeNull();
    });

    it("says what is asked and who asks, and approves with the act that completes the type", async () => {
      const { calls } = render(held(), requestRoutes);
      const bar = await screen.findByTestId("decision-bar");
      expect(within(bar).getByTestId("decision-asked")).toHaveTextContent("Send out the Ford video");
      expect(within(bar).getByText(/Casey Morgan asks/)).toBeInTheDocument();
      expect(within(bar).getByRole("link", { name: "MEDA-387" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-387");
      await userEvent.click(await within(bar).findByRole("button", { name: "Approve and publish" }));
      await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/interactions/${approvalId}/accept`))).toBe(true));
      // The answer refreshes the organization's queries, so the work product reads again.
      await waitFor(() => expect(calls.filter((call) => call.method === "GET" && call.url === detailPath).length).toBeGreaterThan(1));
    });

    it("stops Approve when the request cannot be read", async () => {
      const broken = sendOutRequest({ payload: { title: "Approve the page", detail: "x".repeat(30_000), effect: { kind: "send_out", taskId: deliverableTaskId } } });
      render(held(), [{ path: api(`/companies/${ids.company}/tasks/${deliverableTaskId}/interactions`), body: { items: [broken] } }]);
      const bar = await screen.findByTestId("decision-bar");
      expect(await within(bar).findByText(/cannot read this request/)).toBeInTheDocument();
      expect(within(bar).getByRole("button", { name: /Approve/ })).toBeDisabled();
    });

    /** MYORGA-818: the Editor handed over a new version while the request waited. The person approves what they see. */
    it("says the work changed when a newer version exists, and approves the version on screen", async () => {
      const item = held();
      const newest = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a09";
      const asked = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a08";
      const revision = (id: string, number: number) => ({ id, number, createdAt: "2026-10-30T09:00:00.000Z", author: null, taskId: null, note: null, mediaArtifactId: null, sameFileAs: null });
      const withDeliverable = { ...item, deliverable: { documentId: ids.document, title: "Ford", body: "Ford.", format: "markdown" as const, revisions: [revision(newest, 2), revision(asked, 1)] } };
      const request = sendOutRequest({ payload: { title: "Send out the Ford video", effect: { kind: "send_out", taskId: deliverableTaskId }, revisionId: asked } });
      const { calls } = render(withDeliverable, [{ path: api(`/companies/${ids.company}/tasks/${deliverableTaskId}/interactions`), body: { items: [request] } }, requestRoutes[1]!]);
      const bar = await screen.findByTestId("decision-bar");
      expect(await within(bar).findByTestId("decision-changed")).toHaveTextContent("This work changed after the request. The page shows the newest version. Look at it before you approve.");
      await userEvent.click(within(bar).getByRole("button", { name: "Approve and publish" }));
      await waitFor(() => expect(calls.find((call) => call.url.endsWith(`/interactions/${approvalId}/accept`))?.body).toEqual({ shownRevision: newest }));
    });

    /** MYORGA-818: the yes names the version on screen. An older version on screen is not the newest, so the server refuses it. */
    it("approves the version on screen, not the newest", async () => {
      const item = held();
      const newest = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a09";
      const older = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a08";
      const version = (id: string, number: number) => ({ id, number, createdAt: "2026-10-30T09:00:00.000Z", author: null, taskId: null, note: null, mediaArtifactId: null, sameFileAs: null });
      const withDeliverable = { ...item, deliverable: { documentId: ids.document, title: "Ford", body: "Ford, version 2.", format: "markdown" as const, revisions: [version(newest, 2), version(older, 1)] } };
      const request = sendOutRequest({ payload: { title: "Send out the Ford video", effect: { kind: "send_out", taskId: deliverableTaskId }, revisionId: newest } });
      const { calls } = render(withDeliverable, [
        { path: api(`/companies/${ids.company}/tasks/${deliverableTaskId}/interactions`), body: { items: [request] } },
        requestRoutes[1]!,
        { path: api(`/companies/${ids.company}/documents/${ids.document}/revisions/1`), body: revision({ revisionNumber: 1, body: "Ford, version 1." }) },
      ]);
      const box = await screen.findByTestId("deliverable");
      await userEvent.click(within(box).getByRole("button", { name: "Older version" }));
      expect(await within(box).findByText(/Ford, version 1/)).toBeInTheDocument();
      const bar = await screen.findByTestId("decision-bar");
      await userEvent.click(within(bar).getByRole("button", { name: "Approve and publish" }));
      await waitFor(() => expect(calls.find((call) => call.url.endsWith(`/interactions/${approvalId}/accept`))?.body).toEqual({ shownRevision: older }));
    });

    it("sends it back only with a note", async () => {
      const { calls } = render(held(), requestRoutes);
      const bar = await screen.findByTestId("decision-bar");
      await userEvent.click(within(bar).getByRole("button", { name: "Send back" }));
      const send = within(bar).getByRole("button", { name: "Send back" });
      expect(send).toBeDisabled();
      await userEvent.type(within(bar).getByLabelText("What must change"), "Cut beat 6.");
      await userEvent.click(send);
      await waitFor(() => expect(calls.find((call) => call.url.endsWith(`/interactions/${approvalId}/request-change`))?.body).toEqual({ note: "Cut beat 6." }));
    });
  });

  describe("the deliverable", () => {
    const olderId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f41";
    const older = { id: olderId, kind: "document" as const, title: "Draft one", createdAt: "2026-10-28T09:00:00.000Z", taskId: null };
    const newer = { id: ids.artifact, kind: "document" as const, title: "Draft two", createdAt: "2026-10-29T09:00:00.000Z", taskId: null };
    const artifactRoutes = [
      { path: api(`/companies/${ids.company}/artifacts/${ids.artifact}`), body: artifact({ id: ids.artifact, kind: "document", title: "Draft two", body: null, documentId: ids.document, producedByAgentName: "Maya Chen" }) },
      { path: api(`/companies/${ids.company}/artifacts/${olderId}`), body: artifact({ id: olderId, title: "Draft one", body: "The first draft says less." }) },
      { path: api(`/companies/${ids.company}/documents/${ids.document}`), body: documentDetail({ currentRevision: revision({ body: "# Agent memory\n\nThe second draft says more." }) }) },
    ];

    /** The work product's own document holds the deliverable. Its revisions are the versions, newest first. */
    describe("from the work product's deliverable document", () => {
      const writer = { kind: "agent" as const, id: ids.cmo, name: "Maya Chen" };
      const deliverable = {
        documentId: ids.document,
        title: "Agent memory, explained",
        body: "# Agent memory\n\nThe published page says the most.",
        format: "markdown" as const,
        revisions: [
          { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a03", number: 3, createdAt: "2026-10-30T09:00:00.000Z", author: { kind: "agent" as const, id: ids.ceo, name: "Editor" }, taskId: null, note: "Final edit for the page.", mediaArtifactId: null, sameFileAs: null },
          { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a02", number: 2, createdAt: "2026-10-29T09:00:00.000Z", author: writer, taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b02", note: "Second draft.", mediaArtifactId: null, sameFileAs: null },
          { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a01", number: 1, createdAt: "2026-10-28T09:00:00.000Z", author: writer, taskId: null, note: "First draft.", mediaArtifactId: null, sameFileAs: null },
        ],
      };
      const revisionRoute = (n: number, body: string) => ({ path: api(`/companies/${ids.company}/documents/${ids.document}/revisions/${n}`), body: revision({ revisionNumber: n, body }) });

      it("uses the revision heading when the task and the file have different names", async () => {
        render(workProductDetail({ title: "Check the interviews", deliverable: {
          ...deliverable, title: "Report", body: "# What customers need\n\nCustomer feedback.",
        } }));
        const box = await screen.findByTestId("deliverable");
        expect(within(box).getByTestId("deliverable-title")).toHaveTextContent("What customers need");
        expect(within(box).queryByText("Report")).toBeNull();
        expect(within(screen.getByTestId("work-properties")).getByText("Check the interviews")).toBeVisible();
      });

      it("shows the draft title once when the document and work item share a name", async () => {
        render(workProductDetail({ title: deliverable.title, deliverable: {
          ...deliverable, body: "# Agent memory, explained\n\nBody.", revisions: [deliverable.revisions[2]!],
        } }));
        await screen.findByText(/Body\./);
        expect(screen.getAllByText(deliverable.title)).toHaveLength(1);
        expect(screen.getByText("Version 1")).toBeVisible();
      });

      it("shows the current body, and the switch walks the revisions with author, note and task", async () => {
        const { calls } = render(workProductDetail({ deliverable, artifacts: [newer, older] }), [...artifactRoutes, revisionRoute(2, "The second draft says more.")]);
        const box = await screen.findByTestId("deliverable");
        expect(await within(box).findByText(/The published page says the most/)).toBeInTheDocument();
        expect(within(box).getByTestId("deliverable-title")).toHaveTextContent("Agent memory");
        expect(within(box).getByTestId("deliverable-version")).toHaveTextContent("Version 3 of 3");
        expect(within(box).getByText(/Editor wrote this version on/)).toBeInTheDocument();
        expect(within(box).getByTestId("deliverable-note")).toHaveTextContent("Final edit for the page.");
        expect(within(box).getByRole("button", { name: "Newer version" })).toBeDisabled();
        await userEvent.click(within(box).getByRole("button", { name: "Older version" }));
        expect(await within(box).findByText(/The second draft says more/)).toBeInTheDocument();
        expect(within(box).getByTestId("deliverable-version")).toHaveTextContent("Version 2 of 3");
        expect(within(box).getByText(/Maya Chen wrote this version on/)).toBeInTheDocument();
        expect(within(box).getByTestId("deliverable-note")).toHaveTextContent("Second draft.");
        expect(within(box).getByRole("link", { name: "MEDA-402" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-402");
        // The task documents are not read: the document is the deliverable.
        expect(calls.some((call) => call.url.includes("documents?ownerKind=task"))).toBe(false);
      });

      /**
       * 2026-11-22, Short 6, MYORGA-818: the final was attached at 03:23 UTC. At 03:50 the Editor attached a 10 s
       * working clip to another task, and the page played the newest video, the clip, for approval. A version now
       * names its one file, and the page plays that file and nothing else.
       */
      describe("with a video", () => {
        const video = videoArtifact();
        const clipVideo = videoArtifact({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f82", title: "loop-seam-sample-d14.mp4", asset: { ...video.asset!, id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f83", url: "/api/v1/assets/clip/content" } });
        const final = { id: video.id, kind: "video" as const, title: video.title, createdAt: "2026-10-30T08:00:00.000Z", taskId: null, sha256: "a".repeat(64) };
        // Uploaded after the final, on another task of the work product.
        const clip = { id: clipVideo.id, kind: "video" as const, title: clipVideo.title, createdAt: "2026-10-30T12:00:00.000Z", taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b02", sha256: "b".repeat(64) };
        const routes = [{ path: api(`/companies/${ids.company}/artifacts/${video.id}`), body: video }, { path: api(`/companies/${ids.company}/artifacts/${clipVideo.id}`), body: clipVideo }, revisionRoute(2, "The second draft says more."), revisionRoute(1, "The first draft says less.")];
        /** Versions 3, 2 and 1 name these files. */
        const naming = (files: Array<string | null>, sameFileAs: Array<number | null> = []) => ({ ...deliverable, revisions: deliverable.revisions.map((revision, n) => ({ ...revision, mediaArtifactId: files[n] ?? null, sameFileAs: sameFileAs[n] ?? null })) });
        /** The type declares a video: each version names its one file. */
        const ofVideo = (media: "video" | "image" = "video") => ({ type: { ...workProductDetail().type, deliverableMedia: media } });

        /** MYORGA-801: the Editor changed the words after the person sent version 1 back, and kept the file on purpose. */
        it("says a version keeps the file of the version the person sent back", async () => {
          render(workProductDetail({ ...ofVideo(), deliverable: naming([video.id, video.id, video.id], [1, null, null]), artifacts: [final] }), routes);
          const box = await screen.findByTestId("deliverable");
          expect(await within(box).findByTestId("deliverable-same-file")).toHaveTextContent("Same video file as version 1, which you sent back.");
          await userEvent.click(within(box).getByRole("button", { name: "Older version" }));
          await within(box).findByText(/The second draft says more/);
          expect(within(box).queryByTestId("deliverable-same-file")).toBeNull();
        });

        it("names a picture when the type delivers one", async () => {
          render(workProductDetail({ ...ofVideo("image"), deliverable: naming([video.id, null, null], [1, null, null]), artifacts: [final] }), routes);
          expect(await within(await screen.findByTestId("deliverable")).findByTestId("deliverable-same-file")).toHaveTextContent("Same picture file as version 1, which you sent back.");
        });

        it("shows nothing for a video type with no deliverable document, whatever is attached", async () => {
          render(workProductDetail({ ...ofVideo(), deliverable: null, artifacts: [clip, final] }), routes);
          const box = await screen.findByTestId("deliverable");
          expect(box).toHaveTextContent(/has not handed over a version yet|No one has handed over a version yet/);
          expect(within(box).queryByTestId("deliverable-video")).toBeNull();
        });

        it("plays the file the version names, not a newer clip", async () => {
          render(workProductDetail({ ...ofVideo(), deliverable: naming([video.id, null, null]), artifacts: [clip, final] }), routes);
          const box = await screen.findByTestId("deliverable");
          expect(await within(box).findByTestId("deliverable-video")).toHaveAttribute("src", video.asset!.url);
          expect(within(box).queryByTestId("deliverable-no-media")).toBeNull();
        });

        it("says this version has no video yet when it names no file, and plays nothing", async () => {
          render(workProductDetail({ ...ofVideo(), deliverable: naming([null, null, null]), artifacts: [clip, final] }), routes);
          const box = await screen.findByTestId("deliverable");
          expect(await within(box).findByTestId("deliverable-no-media")).toHaveTextContent("This version has no video yet.");
          expect(within(box).queryByTestId("deliverable-video")).toBeNull();
        });

        it("plays the file each older version names when the person steps back", async () => {
          render(workProductDetail({ ...ofVideo(), deliverable: naming([clipVideo.id, video.id, null]), artifacts: [clip, final] }), routes);
          const box = await screen.findByTestId("deliverable");
          expect(await within(box).findByTestId("deliverable-video")).toHaveAttribute("src", clipVideo.asset!.url);
          await userEvent.click(within(box).getByRole("button", { name: "Older version" }));
          expect(await within(box).findByText(/The second draft says more/)).toBeInTheDocument();
          expect(within(box).getByTestId("deliverable-video")).toHaveAttribute("src", video.asset!.url);
          await userEvent.click(within(box).getByRole("button", { name: "Older version" }));
          expect(await within(box).findByText(/The first draft says less/)).toBeInTheDocument();
          expect(within(box).getByTestId("deliverable-no-media")).toHaveTextContent("This version has no video yet.");
          expect(within(box).queryByTestId("deliverable-video")).toBeNull();
        });
      });

      it("shows no notice for a deliverable that has no picture or video", async () => {
        render(workProductDetail({ deliverable, artifacts: [newer, older] }), artifactRoutes);
        const box = await screen.findByTestId("deliverable");
        expect(await within(box).findByText(/The published page says the most/)).toBeInTheDocument();
        expect(within(box).queryByTestId("deliverable-no-media")).toBeNull();
      });

      it("shows no switch for a deliverable with one version", async () => {
        render(workProductDetail({ deliverable: { ...deliverable, revisions: [deliverable.revisions[0]!] } }));
        const box = await screen.findByTestId("deliverable");
        expect(await within(box).findByText(/The published page says the most/)).toBeInTheDocument();
        expect(within(box).queryByTestId("deliverable-version")).toBeNull();
      });
    });

    it("says who has not handed over a version yet", async () => {
      render();
      expect(await screen.findByTestId("deliverable")).toHaveTextContent(/has not handed over a version yet/);
    });

    it("renders the newest version in full, and the switch opens the older one", async () => {
      render(workProductDetail({ artifacts: [newer, older] }), artifactRoutes);
      const deliverable = await screen.findByTestId("deliverable");
      expect(await within(deliverable).findByText(/The second draft says more/)).toBeInTheDocument();
      expect(within(deliverable).getByTestId("deliverable-title")).toHaveTextContent("Draft two");
      expect(within(deliverable).getByText(/Maya Chen handed it over on/)).toBeInTheDocument();
      expect(within(deliverable).getByTestId("deliverable-version")).toHaveTextContent("Version 2 of 2");
      expect(within(deliverable).getByRole("button", { name: "Newer version" })).toBeDisabled();
      await userEvent.click(within(deliverable).getByRole("button", { name: "Older version" }));
      expect(await within(deliverable).findByText(/The first draft says less/)).toBeInTheDocument();
      expect(within(deliverable).getByTestId("deliverable-version")).toHaveTextContent("Version 1 of 2");
    });

    /** An agent hands over its work as a document on its task. A draft written again on a later task is version 2. */
    it("shows the newest task document, and an earlier document with the same key is the older version", async () => {
      const first = workTask().id;
      const second = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b02";
      const outlineId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6d01";
      const draftOne = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6d02";
      const draftTwo = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6d03";
      const docs = (ownerId: string) => api(`/companies/${ids.company}/documents?ownerKind=task&ownerId=${ownerId}`);
      const detail = (id: string, body: string) => ({ path: api(`/companies/${ids.company}/documents/${id}`), body: documentDetail({ id, currentRevision: revision({ documentId: id, body }) }) });
      render(workProductDetail(), [
        { path: docs(first), body: { items: [documentRow({ id: outlineId, ownerId: first, key: "outline", title: "Outline", updatedAt: "2026-10-28T08:00:00.000Z" }), documentRow({ id: draftOne, ownerId: first, key: "draft", title: "Draft one", updatedAt: "2026-10-28T09:00:00.000Z" })] } },
        { path: docs(second), body: { items: [documentRow({ id: draftTwo, ownerId: second, key: "draft", title: "Draft two", updatedAt: "2026-10-28T10:00:00.000Z" })] } },
        detail(draftOne, "The first draft says less."),
        detail(draftTwo, "The second draft says more."),
      ]);
      const deliverable = await screen.findByTestId("deliverable");
      expect(await within(deliverable).findByText(/The second draft says more/)).toBeInTheDocument();
      expect(within(deliverable).getByTestId("deliverable-title")).toHaveTextContent("Draft two");
      expect(within(deliverable).getByText(/Maya Chen handed it over on/)).toBeInTheDocument();
      expect(within(deliverable).getByRole("link", { name: "MEDA-402" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-402");
      expect(within(deliverable).getByTestId("deliverable-version")).toHaveTextContent("Version 2 of 2");
      await userEvent.click(within(deliverable).getByRole("button", { name: "Older version" }));
      expect(await within(deliverable).findByText(/The first draft says less/)).toBeInTheDocument();
      expect(within(deliverable).getByTestId("deliverable-title")).toHaveTextContent("Draft one");
    });

    it("keeps a past artifact’s handoff date distinct from publication", async () => {
      render(workProductDetail({ artifacts: [newer], sentOutAt: "2026-10-29T09:00:00.000Z" }), artifactRoutes);
      const deliverable = await screen.findByTestId("deliverable");
      expect(await within(deliverable).findByText(/The second draft says more/)).toBeInTheDocument();
      expect(deliverable).toHaveTextContent(/handed it over on Oct 29/);
      expect(deliverable).not.toHaveTextContent(/Published|Out since/);
      expect(within(deliverable).queryByTestId("deliverable-version")).toBeNull();
    });
  });
});

it("opens the existing editable review for the current version from a previously handed-over item", async () => {
  render(workProductDetail({
    sentOutAt: "2026-11-05T13:00:00.000Z",
    pendingDocumentReview: { threadId: ids.task1, attemptId: ids.event1, taskId: ids.task2, revisionId: ids.task3, revisionNumber: 15 },
  }));
  const review = await screen.findByRole("link", { name: "Review this version" });
  expect(review).toHaveAttribute("href", `/c/acme/inbox?view=all&item=${ids.task1}&attempt=${ids.event1}&revision=${ids.task3}`);
  expect(review.parentElement).toHaveTextContent("Awaiting your approval · Version 15");
});

it("does not ask for a handoff on internal work with no document or artifact", async () => {
  const detail = workProductDetail();
  render({ ...detail, type: { ...detail.type, isDeliverable: false }, deliverable: null, artifacts: [], tasks: { ...detail.tasks, items: [] } });
  await screen.findByTestId("stage-bar");
  expect(screen.queryByText(/handed over a version yet/)).toBeNull();
});
