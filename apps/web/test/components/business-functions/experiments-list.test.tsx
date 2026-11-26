import { act, screen, waitFor, within } from "@testing-library/react";
import type { ExperimentRead } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { businessFunction, withTrait } from "@/components/teams/test-fixtures";
import { ExperimentsList } from "../../../src/components/business-functions/experiments-list";

const testing = withTrait(businessFunction(), "hasArms", true);
const path = api(`/companies/${ids.company}/business-functions/${testing.id}/experiments`);

const experiment = (overrides: Partial<ExperimentRead> = {}): ExperimentRead => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a01",
  companyId: ids.company,
  businessFunctionId: testing.id,
  question: "Does a question in the title bring more clicks?",
  choiceField: "titleStyle",
  values: ["question", "statement"],
  measureId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a02",
  expected: "The question title wins.",
  startedAt: "2026-11-01",
  reviewOn: "2026-11-29",
  status: "running",
  result: null,
  keptValue: null,
  reviewTaskId: null,
  createdByAgentId: null,
  hypothesisId: null,
  createdAt: "2026-11-01T09:00:00.000Z",
  updatedAt: "2026-11-01T09:00:00.000Z",
  measureKey: "clicks",
  readout: [
    { value: "question", median: 120, sampleSize: 6 },
    { value: "statement", median: null, sampleSize: 0 },
  ],
  ...overrides,
});

const render = (fn = testing, items: ExperimentRead[] = []) => {
  const calls = mockFetch([{ path, body: { items } }]);
  renderWithProviders(<ExperimentsList fn={fn} />, { company: company() });
  return calls;
};

describe("ExperimentsList", () => {
  it("shows the question, both values with median and sample size, and the review day", async () => {
    render(testing, [experiment()]);
    const row = await screen.findByTestId("experiment");
    expect(within(row).getByText("Does a question in the title bring more clicks?")).toBeInTheDocument();
    const [first, second] = within(row).getAllByTestId("experiment-value");
    expect(first).toHaveTextContent("question");
    expect(first).toHaveTextContent("120 median, 6 pieces");
    expect(second).toHaveTextContent("statement");
    expect(second).toHaveTextContent("No reading yet");
    expect(within(row).getByText("Read on 29 Nov 2026")).toBeInTheDocument();
  });

  it("shows the decision day and the kept value for a kept test, and the day for a dropped test", async () => {
    render(testing, [
      experiment({ status: "kept", keptValue: "question", result: "Question: 120. Statement: 90.", updatedAt: "2026-11-29T16:00:00.000Z" }),
      experiment({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a03", question: "Does a longer title help?", status: "dropped", result: "A tie.", updatedAt: "2026-12-02T08:00:00.000Z" }),
    ]);
    const rows = await screen.findAllByTestId("experiment");
    expect(within(rows[0]!).getByText("Decided 29 Nov 2026: kept question")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Question: 120. Statement: 90.")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Decided 2 Dec 2026: dropped")).toBeInTheDocument();
  });

  it("draws nothing and sends no request when the function does not test", async () => {
    const calls = render(withTrait(testing, "hasArms", false), [experiment()]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByTestId("experiments")).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("draws nothing when the function has no test", async () => {
    const calls = render(testing, []);
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByTestId("experiments")).toBeNull();
  });
});
