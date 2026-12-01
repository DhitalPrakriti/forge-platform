import type { RunEvent } from "@/lib/api/types";
import { date } from "@/lib/utils";
import { JsonDetails } from "../ui/shared";

const eventLabels: Record<string, [string, string]> = {
  CREATED: ["Run created", "FORGE saved the request and its agent version."],
  QUEUED: ["Queued", "The run is waiting for a worker."],
  RUNNING: ["Running", "FORGE is executing or continuing the run."],
  CHECKPOINT: ["Progress saved", "FORGE saved a point it can resume from."],
  WAITING_FOR_TOOL: [
    "Waiting for tool",
    "The run is waiting for a tool result.",
  ],
  WAITING_FOR_APPROVAL: [
    "Waiting for approval",
    "A reviewer needs to decide whether the tool can run.",
  ],
  RETRYING: ["Retry scheduled", "FORGE will try the step again."],
  COMPLETED: ["Run completed", "The run finished and its result was saved."],
  FAILED: ["Run failed", "The run stopped because of an error."],
  CANCELLED: ["Run cancelled", "The run was cancelled before it finished."],
  TIMED_OUT: ["Run timed out", "The run reached its time limit."],
  MODEL_CALL_STARTED: [
    "Model call started",
    "FORGE started a request to the model.",
  ],
  MODEL_FALLBACK: [
    "Fallback model selected",
    "FORGE switched to a fallback model.",
  ],
  TOOL_CALL_REQUESTED: ["Tool requested", "The model asked to use a tool."],
  TOOL_POLICY_ALLOWED: [
    "Tool allowed by policy",
    "The tool passed a policy check.",
  ],
  TOOL_CALL_FINISHED: [
    "Tool call resolved",
    "FORGE recorded the tool outcome.",
  ],
  APPROVAL_DECIDED: [
    "Approval decided",
    "A reviewer approved or denied the request.",
  ],
  RESUME_REQUESTED: [
    "Resume requested",
    "FORGE received a request to continue the run.",
  ],
};

const checkpointPhases: Record<string, string> = {
  MODEL: "FORGE saved the model step so the run can resume from this point.",
  TOOLS: "FORGE saved the tool step so the run can resume from this point.",
  TERMINAL: "FORGE saved the final execution state.",
};

export function EventTimeline({ events }: { events: RunEvent[] }) {
  if (!events.length) {
    return <p className="muted">No events have been recorded yet.</p>;
  }

  return (
    <ol className="timeline" role="list">
      {events.map((event) => {
        const [title, description] = eventLabels[event.event_type] ?? [
          event.event_type.replaceAll("_", " "),
          "",
        ];
        const phase = event.payload.phase;
        const detail =
          event.event_type === "CHECKPOINT" && typeof phase === "string"
            ? (checkpointPhases[phase] ?? description)
            : description;

        return (
          <li key={event.id} data-event={event.event_type}>
            <span className="timeline-dot" aria-hidden="true" />
            <div className="timeline-heading">
              <strong>{title}</strong>
              <time dateTime={event.created_at}>{date(event.created_at)}</time>
            </div>
            {detail && <p className="timeline-description">{detail}</p>}
            {Object.keys(event.payload).length > 0 && (
              <JsonDetails
                value={{
                  event_type: event.event_type,
                  sequence_number: event.sequence_number,
                  payload: event.payload,
                }}
                label="Technical details"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
