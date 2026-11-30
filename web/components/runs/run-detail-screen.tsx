"use client";
import Link from "next/link";
import { MarkdownOutput } from "../ui/markdown-output";
import { EventTimeline } from "./event-timeline";
import { FollowUp } from "./follow-up";
import { useEffect, useState } from "react";
import {
  useMutation,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { api } from "@/lib/api/forge";
import { rememberRun } from "@/lib/storage";
import { cost, date, shortId } from "@/lib/utils";
import { useWorkspace } from "../layout/providers";
import { WorkspaceScreen } from "../workspace/workspace-screen";
import {
  Badge,
  Card,
  ErrorNotice,
  JsonDetails,
  Loading,
  PageHeading,
} from "../ui/shared";
import { ApprovalPanel } from "../approvals/approval-panel";
import { ToolCallInspector } from "../tools/tool-call-inspector";
import { ConfirmDialog } from "../ui/confirm-dialog";
import { useRouter } from "next/navigation";
import { Button } from "../ui/button";
const active = (status?: string) =>
  [
    "CREATED",
    "QUEUED",
    "RUNNING",
    "RETRYING",
    "WAITING_FOR_TOOL",
    "WAITING_FOR_APPROVAL",
  ].includes(status || "");
export function RunDetailScreen({ runId }: { runId: string }) {
  const { workspace } = useWorkspace();
  const client = useQueryClient();
  const router = useRouter();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [retryKey] = useState(() => crypto.randomUUID());
  const control = useMutation({
    mutationFn: (action: "cancel" | "retry") =>
      action === "cancel"
        ? api.cancelRun(workspace!.id, runId)
        : api.retryRun(workspace!.id, runId, `retry:${runId}:${retryKey}`),
    onSuccess: (value) => {
      setConfirmCancel(false);
      void client.invalidateQueries({ queryKey: [workspace!.id] });
      if (value.id !== runId) router.push(`/runs/${value.id}`);
    },
  });
  const [copyState, setCopyState] = useState("");
  const [storageWarning, setStorageWarning] = useState(false);
  const run = useQuery({
    queryKey: [workspace?.id, "run", runId],
    queryFn: () => api.run(workspace!.id, runId),
    enabled: !!workspace,
    refetchInterval: (query) =>
      active(query.state.data?.status) ? 2000 : false,
  });
  const events = useInfiniteQuery({
    queryKey: [workspace?.id, "events", runId],
    queryFn: ({ pageParam }) => api.events(workspace!.id, runId, pageParam),
    enabled: !!workspace && !!run.data,
    initialPageParam: -1,
    getNextPageParam: (last) =>
      last.length === 100 ? last[last.length - 1].sequence_number : undefined,
    refetchInterval: active(run.data?.status) ? 2000 : false,
  });
  const calls = useQuery({
    queryKey: [workspace?.id, "model-calls", runId],
    queryFn: () => api.modelCalls(workspace!.id, runId),
    enabled: !!workspace && !!run.data,
    refetchInterval: active(run.data?.status) ? 2000 : false,
  });
  const orgId = workspace?.id;
  const status = run.data?.status;
  useEffect(() => {
    if (orgId && status) {
      setStorageWarning(!rememberRun(orgId, runId)); // eslint-disable-line react-hooks/set-state-in-effect
      void client.invalidateQueries({ queryKey: [orgId, "events", runId] });
      void client.invalidateQueries({ queryKey: [orgId, "tool-calls", runId] });
      void client.invalidateQueries({
        queryKey: [orgId, "model-calls", runId],
      });
    }
  }, [orgId, runId, status, client]);
  if (!workspace) return <WorkspaceScreen />;
  const value = run.data;
  return (
    <>
      <Link href="/runs" className="back-link">
        <ArrowLeft size={15} />
        Run history
      </Link>
      <ErrorNotice error={run.error} retry={() => void run.refetch()} />
      {run.isPending && <Loading />}
      {value && (
        <>
          <PageHeading
            eyebrow="RUN INSPECTOR"
            title={`Run ${shortId(runId)}`}
            description="Saved execution evidence, from request to result."
            action={
              <Button
                variant="outline"
                onClick={() => {
                  void run.refetch();
                  void events.refetch();
                  void calls.refetch();
                  void client.invalidateQueries({
                    queryKey: [workspace.id, "tool-calls", runId],
                  });
                }}
              >
                <RefreshCw size={15} />
                Refresh
              </Button>
            }
          />
          <ErrorNotice error={control.error} />
          {control.isSuccess &&
            control.variables === "cancel" &&
            active(value.status) && (
              <p role="status" className="notice">
                Cancellation requested. Waiting for the worker’s next safe
                boundary.
              </p>
            )}
          {value.retry_of_run_id && (
            <Link className="text-link" href={`/runs/${value.retry_of_run_id}`}>
              Retry of run {shortId(value.retry_of_run_id)}
            </Link>
          )}
          {value.execution_config.execution_mode === "queued" && (
            <div className="actions">
              {active(value.status) && (
                <Button
                  variant="outline"
                  disabled={control.isPending}
                  onClick={() => setConfirmCancel(true)}
                >
                  Cancel run
                </Button>
              )}
              {["FAILED", "TIMED_OUT", "CANCELLED"].includes(value.status) && (
                <Button
                  variant="outline"
                  disabled={control.isPending}
                  onClick={() => control.mutate("retry")}
                >
                  Retry as new run
                </Button>
              )}
              <span className="muted">
                Queued execution · progress is saved by the worker.
              </span>
            </div>
          )}
          <ConfirmDialog
            open={confirmCancel}
            onOpenChange={setConfirmCancel}
            title="Cancel this run?"
            description="The worker stops at its next safe boundary. An already authorized tool may finish; cancellation does not undo completed effects."
            cancelLabel="Keep running"
            confirmLabel="Request cancellation"
            pending={control.isPending}
            onConfirm={() => control.mutate("cancel")}
          />
          <div className="metadata-strip">
            <Badge>{value.status}</Badge>
            <Badge>{value.execution_config.provider || "UNKNOWN"}</Badge>
            <span className="mono break-word">{runId}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(runId);
                  setCopyState("Copied");
                } catch {
                  setCopyState("Select the ID above to copy it.");
                }
              }}
              aria-label="Copy run ID"
            >
              {copyState === "Copied" ? (
                <Check size={14} />
              ) : (
                <Copy size={14} />
              )}
            </Button>
            <span role="status" className="muted">
              {copyState}
            </span>
          </div>
          {storageWarning && (
            <p className="notice">
              Browser storage is unavailable. Save this run ID to open it later.
            </p>
          )}
          {value.execution_config.provider === "fake" && (
            <div className="notice">
              <strong>FAKE MODEL</strong>
              <span>
                This run tested the application flow. No AI provider was called;
                token counts are simulated.
              </span>
            </div>
          )}
          {value.error_code && (
            <div role="alert" className="error-notice">
              <div>
                <strong>
                  Run {value.status.toLowerCase().replaceAll("_", " ")}
                </strong>
                <p className="mono">{value.error_code}</p>
                <p>
                  {value.error_code === "APPROVAL_EXPIRED"
                    ? "The tool request expired before approval. Start a new test from this version, then review Tool approvals at the top of the run."
                    : "Inspect the saved records below for failure details."}
                </p>
              </div>
            </div>
          )}
          {active(value.status) && (
            <Loading
              label={
                value.status === "WAITING_FOR_APPROVAL"
                  ? "Action required: review the tool request below to continue."
                  : "Run is active. Refreshing saved evidence every 2 seconds…"
              }
            />
          )}
          <ApprovalPanel
            key={workspace.id + runId}
            org={workspace.id}
            runId={runId}
            status={value.status}
            automatic={value.execution_config.execution_mode === "queued"}
          />
          <Card title="Latest conversation">
            <div className="conversation-message">
              <strong>You</strong>
              <p className="preserve output-text">{value.input.message}</p>
            </div>
            <div className="conversation-message" aria-live="polite">
              <strong>Assistant</strong>
              <MarkdownOutput
                text={
                  value.output?.message ??
                  (value.status === "WAITING_FOR_APPROVAL"
                    ? "Approve the tool request above to continue."
                    : active(value.status)
                      ? "Working on your response…"
                      : "No answer was recorded. You can retry this run using the button above.")
                }
              />
            </div>
          </Card>
          {value.status === "COMPLETED" && (
            <FollowUp
              key={value.id}
              org={workspace.id}
              runId={value.id}
              versionId={value.agent_version_id}
            />
          )}
          {Array.isArray(value.execution_config.conversation_history) &&
            value.execution_config.conversation_history.length > 0 && (
              <details>
                <summary>Earlier messages</summary>
                <Card title="Conversation history">
                  {value.execution_config.conversation_history.map(
                    (
                      message: { role: string; content: string },
                      index: number,
                    ) => (
                      <div className="conversation-message" key={index}>
                        <strong>
                          {message.role === "user" ? "You" : "Assistant"}
                        </strong>
                        <MarkdownOutput text={message.content} />
                      </div>
                    ),
                  )}
                </Card>
              </details>
            )}
          {typeof value.execution_config.parent_run_id === "string" && (
            <Link
              className="back-link"
              href={`/runs/${value.execution_config.parent_run_id}`}
            >
              View previous turn
            </Link>
          )}
          <div className="summary-grid">
            <Card>
              <div className="metric-label">Model calls</div>
              <div className="metric-value">{value.model_calls_count}</div>
              <p className="muted">{value.tool_calls_count} tool calls</p>
            </Card>
            <Card>
              <div className="metric-label">Recorded cost</div>
              <div className="metric-value cost-value">
                {cost(value.total_cost)}
              </div>
              <p className="muted">
                Standard paid text estimate; unknown cost is not zero
              </p>
            </Card>
            <Card>
              <div className="metric-label">Version</div>
              <Link
                className="metric-value text-link"
                href={`/agents/${value.agent_id}/versions/${value.agent_version_id}`}
              >
                {shortId(value.agent_version_id)}
                <ExternalLink size={15} />
              </Link>
              <p className="muted">Exact configuration used</p>
            </Card>
          </div>
          {value.execution_config.cost_summary?.unknown_calls ? (
            <p className="inset-note">
              Known subtotal:{" "}
              {cost(value.execution_config.cost_summary.known_cost_usd)} ·{" "}
              {value.execution_config.cost_summary.unknown_calls} calls with
              unknown cost. Total remains unknown.
            </p>
          ) : null}
          {value.execution_config.active_model && (
            <p className="inset-note">
              Fallback selected: {value.execution_config.active_model} (
              {value.execution_config.active_provider}). Original model:{" "}
              {value.execution_config.requested_model}.
            </p>
          )}
          <div className="inspector-grid">
            <Card title="Event timeline">
              <ErrorNotice
                error={events.error}
                retry={() => void events.refetch()}
              />
              {events.isPending && <Loading />}
              {events.data && (
                <EventTimeline events={events.data.pages.flat()} />
              )}
              {events.hasNextPage && (
                <Button
                  variant="outline"
                  disabled={events.isFetchingNextPage}
                  onClick={() => void events.fetchNextPage()}
                >
                  Load more events
                </Button>
              )}
            </Card>
            <Card
              title="Model calls"
              subtitle="Provider, usage, latency, and result evidence."
            >
              <ErrorNotice
                error={calls.error}
                retry={() => void calls.refetch()}
              />
              {calls.isPending && <Loading />}
              {calls.data?.length === 0 && (
                <p className="muted">No model call has been recorded.</p>
              )}
              {calls.data?.map((call) => (
                <div className="model-call" key={call.id}>
                  <div className="actions">
                    <Badge>{call.provider}</Badge>
                    <Badge>{call.status}</Badge>
                  </div>
                  <dl className="definition-list">
                    <div>
                      <dt>Requested model</dt>
                      <dd className="mono">{call.model}</dd>
                    </div>
                    <div>
                      <dt>Actual model</dt>
                      <dd className="mono">
                        {call.actual_model ?? "Not available"}
                      </dd>
                    </div>
                    <div>
                      <dt>Input / output tokens</dt>
                      <dd>
                        {call.input_tokens ?? "—"} / {call.output_tokens ?? "—"}
                      </dd>
                    </div>
                    <div>
                      <dt>Latency</dt>
                      <dd>
                        {call.latency_ms === null
                          ? "Not available"
                          : `${call.latency_ms} ms`}
                      </dd>
                    </div>
                    <div>
                      <dt>Estimated cost</dt>
                      <dd>
                        {cost(call.estimated_cost)}{" "}
                        {call.cost_details?.status && (
                          <span className="muted">
                            ·{" "}
                            {call.cost_details.status
                              .toLowerCase()
                              .replaceAll("_", " ")}
                          </span>
                        )}
                      </dd>
                    </div>
                    {call.error_type && (
                      <div>
                        <dt>Error type</dt>
                        <dd>{call.error_type}</dd>
                      </div>
                    )}
                  </dl>
                  <JsonDetails value={call} label="Model-call data" />
                </div>
              ))}
            </Card>
          </div>
          <ToolCallInspector
            org={workspace.id}
            runId={runId}
            active={active(value.status)}
          />
          <Card title="Run record">
            <dl className="definition-list">
              <div>
                <dt>Started</dt>
                <dd>{date(value.started_at)}</dd>
              </div>
              <div>
                <dt>Completed</dt>
                <dd>{date(value.completed_at)}</dd>
              </div>
              <div>
                <dt>Runtime build</dt>
                <dd className="mono">{value.runtime_build_version}</dd>
              </div>
            </dl>
            <JsonDetails value={value} />
          </Card>
        </>
      )}
    </>
  );
}
