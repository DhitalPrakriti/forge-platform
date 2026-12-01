"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/forge";
import { Badge, Card, ErrorNotice, JsonDetails, Field } from "../ui/shared";
import { Button } from "../ui/button";
import { ReviewerSignIn } from "./reviewer-sign-in";
import { ConfirmDialog } from "../ui/confirm-dialog";

export function ApprovalPanel({
  org,
  runId,
  status,
  automatic = false,
}: {
  org: string;
  runId: string;
  status: string;
  automatic?: boolean;
}) {
  const client = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (status !== "WAITING_FOR_APPROVAL") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);
  const reviewer = useQuery({
    queryKey: [org, "reviewer-session"],
    queryFn: () => api.reviewerSession(org),
    refetchInterval: 60_000,
  });
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState<{
    id: string;
    verdict: "approve" | "deny";
  } | null>(null);
  const approvals = useQuery({
    queryKey: [org, "approvals", runId],
    queryFn: () => api.approvals(org, runId),
    refetchInterval: status === "WAITING_FOR_APPROVAL" ? 2000 : false,
  });
  const action = useMutation({
    mutationFn: async ({
      id,
      verdict,
    }: {
      id: string;
      verdict: "approve" | "deny" | "resume";
    }) => {
      if (verdict === "resume") return api.resumeRun(org, runId);
      return api.decideApproval(org, id, verdict, reason.trim());
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: [org, "reviewer-session"] });
    },
    onSuccess: () => {
      setConfirm(null);
      void client.invalidateQueries({ queryKey: [org] });
    },
  });
  if (!approvals.data?.length && !approvals.error) return null;
  return (
    <Card
      title="Tool approvals"
      subtitle={
        automatic
          ? "Review the exact request. Approval schedules the worker to continue automatically."
          : "Review the exact request. Approval is saved before you resume the run."
      }
    >
      <ErrorNotice
        error={approvals.error || action.error}
        retry={() => void approvals.refetch()}
      />
      {status === "WAITING_FOR_APPROVAL" && (
        <div className="form-stack">
          <ReviewerSignIn org={org} />
          <Field name="decision-reason" label="Decision reason">
            <textarea
              id="decision-reason"
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </div>
      )}
      {approvals.data?.map((a) => (
        <div className="model-call" key={a.id}>
          <h3>{a.summary}</h3>
          <Badge>{a.status}</Badge>
          <p>Expires: {new Date(a.expires_at).toLocaleString()}</p>
          {a.status === "PENDING" && status === "WAITING_FOR_APPROVAL" && (
            <p className="inset-note">
              {Date.parse(a.expires_at) > now
                ? `Time remaining: ${Math.ceil((Date.parse(a.expires_at) - now) / 1000)} seconds. Review and approve to continue.`
                : "Approval deadline passed. Waiting for the server to update this run."}
            </p>
          )}
          <p className="mono break-word">Request hash: {a.request_hash}</p>
          <JsonDetails label="Exact tool request" value={a.requested_payload} />
          {a.reviewed_by && (
            <p>
              Reviewer: {a.reviewed_by} · {a.decision_reason}
            </p>
          )}
          {status === "WAITING_FOR_APPROVAL" && (
            <div className="actions">
              {a.status === "PENDING" && (
                <>
                  {(["approve", "deny"] as const).map((verdict) => (
                    <Button
                      key={verdict}
                      variant={verdict === "deny" ? "outline" : "default"}
                      disabled={
                        !reviewer.data?.signed_in ||
                        !reason.trim() ||
                        action.isPending ||
                        Date.parse(a.expires_at) <= now
                      }
                      onClick={() => setConfirm({ id: a.id, verdict })}
                    >
                      {verdict === "approve"
                        ? "Approve tool call"
                        : "Deny tool call"}
                    </Button>
                  ))}
                </>
              )}
              {a.status === "APPROVED" && (
                <Button
                  disabled={!reviewer.data?.signed_in || action.isPending}
                  onClick={() => action.mutate({ id: a.id, verdict: "resume" })}
                >
                  {automatic ? "Wake worker again" : "Resume approved run"}
                </Button>
              )}
            </div>
          )}
        </div>
      ))}
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm?.verdict === "approve"
            ? "Approve this exact tool call?"
            : "Deny this tool call?"
        }
        description={
          automatic
            ? "Your decision and reason will be saved. Approval schedules execution of this exact request; denial cancels the run."
            : "Your decision and reason will be saved. Denial cancels the run. Approval allows you to resume while the request remains valid and unexpired."
        }
        confirmLabel="Save decision"
        pending={action.isPending}
        onConfirm={() => confirm && action.mutate(confirm)}
      />
    </Card>
  );
}
