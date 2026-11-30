import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { EventTimeline } from "@/components/runs/event-timeline";

it("explains saved progress and offers raw details only for events with a payload", () => {
  const common = { run_id: "run", created_at: "2026-11-28T19:26:15Z" };
  render(
    <EventTimeline
      events={[
        {
          ...common,
          id: "1",
          sequence_number: 0,
          event_type: "CREATED",
          payload: {},
        },
        {
          ...common,
          id: "2",
          sequence_number: 1,
          event_type: "CHECKPOINT",
          payload: { phase: "MODEL", schema: 2 },
        },
      ]}
    />,
  );
  const [created, checkpoint] = screen.getAllByRole("listitem");
  expect(within(created).getByText("Run created")).toBeVisible();
  expect(
    within(created).queryByText("Technical details"),
  ).not.toBeInTheDocument();
  expect(within(checkpoint).getByText(/saved the model step/)).toBeVisible();
  expect(checkpoint.querySelector("details")).not.toHaveAttribute("open");
  expect(checkpoint.querySelector("pre")).toHaveTextContent('"schema": 2');
});
