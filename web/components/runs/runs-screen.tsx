"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight } from "lucide-react";
import { api } from "@/lib/api/forge";
import { organizationIdSchema } from "@/lib/schemas";
import { cost, date, shortId } from "@/lib/utils";
import { useWorkspace } from "../layout/providers";
import { WorkspaceScreen } from "../workspace/workspace-screen";
import {
  Badge,
  Card,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageHeading,
} from "../ui/shared";
import { Button } from "../ui/button";
export function RunsScreen() {
  const { workspace } = useWorkspace();
  const router = useRouter();
  const [page, setPage] = useState({ org: workspace?.id, offset: 0 });
  const offset = page.org === workspace?.id ? page.offset : 0;
  const records = useQuery({
    queryKey: [workspace?.id, "runs", offset],
    queryFn: () => api.runs(workspace!.id, offset),
    enabled: !!workspace,
    refetchOnMount: "always",
  });
  const form = useForm<{ id: string }>({
    resolver: zodResolver(organizationIdSchema),
    defaultValues: { id: "" },
  });
  if (!workspace) return <WorkspaceScreen />;
  return (
    <>
      <PageHeading
        eyebrow="EXECUTION HISTORY"
        title="Runs"
        description="Inspect what your agents did, using records saved by the backend."
      />
      <Card
        title="Open a run"
        subtitle="Paste a run ID returned by the API or shared from this console."
      >
        <form
          noValidate
          className="inline-form"
          onSubmit={form.handleSubmit(({ id }) => router.push(`/runs/${id}`))}
        >
          <Field
            name="run-id"
            label="Run ID"
            error={
              form.formState.errors.id ? "Enter a valid run UUID." : undefined
            }
          >
            <input
              id="run-id"
              className="mono"
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              {...form.register("id")}
            />
          </Field>
          <Button type="submit">
            Open run
            <ArrowRight size={16} />
          </Button>
        </form>
      </Card>
      <Card
        title="Workspace run history"
        subtitle="Saved runs across browsers, newest first."
      >
        <ErrorNotice
          error={records.error}
          retry={() => void records.refetch()}
        />
        {records.isPending && <Loading />}
        {records.data?.length === 0 ? (
          <Empty title="No runs on this page">
            <p>Choose an agent version and send a test message.</p>
            <Button asChild>
              <Link href="/agents">
                Choose an agent
                <ArrowRight size={16} />
              </Link>
            </Button>
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Status</th>
                  <th>Provider</th>
                  <th>Cost</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {records.data?.map((record) => (
                  <tr key={record.id}>
                    <td>
                      <Link
                        className="text-link mono"
                        href={`/runs/${record.id}`}
                      >
                        {shortId(record.id)} <ArrowRight size={13} />
                      </Link>
                    </td>
                    <td>
                      <Badge>{record.status}</Badge>
                    </td>
                    <td>
                      <Badge>
                        {record.execution_config.provider || "UNKNOWN"}
                      </Badge>
                    </td>
                    <td>{cost(record.total_cost)}</td>
                    <td className="muted">{date(record.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="actions">
          <Button
            variant="outline"
            disabled={offset === 0 || records.isFetching}
            onClick={() =>
              setPage({ org: workspace.id, offset: Math.max(0, offset - 20) })
            }
          >
            Newer runs
          </Button>
          <Button
            variant="outline"
            disabled={records.data?.length !== 20 || records.isFetching}
            onClick={() => setPage({ org: workspace.id, offset: offset + 20 })}
          >
            Older runs
          </Button>
          <Button
            variant="ghost"
            disabled={records.isFetching}
            onClick={() => void records.refetch()}
          >
            Refresh runs
          </Button>
        </div>
      </Card>
    </>
  );
}
