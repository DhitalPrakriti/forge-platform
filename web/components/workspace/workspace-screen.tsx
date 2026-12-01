"use client";
import { ReviewerSignIn } from "../approvals/reviewer-sign-in";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, Link2 } from "lucide-react";
import { api } from "@/lib/api/forge";
import {
  identitySchema,
  organizationIdSchema,
  type IdentityValues,
} from "@/lib/schemas";
import { useWorkspace } from "../layout/providers";
import { Button } from "../ui/button";
import { Card, ErrorNotice, Field, Loading, PageHeading } from "../ui/shared";
import { WorkspaceAccessScreen } from "./workspace-access-screen";

export function WorkspaceScreen() {
  const { workspace, connect } = useWorkspace();
  const router = useRouter();
  const access = useQuery({
    queryKey: ["workspace-access"],
    queryFn: api.workspaceAccess,
  });
  const protectedWorkspace = access.data?.sign_in_required === true;
  const createForm = useForm<IdentityValues>({
    resolver: zodResolver(identitySchema),
    defaultValues: { name: "", slug: "" },
  });
  const connectForm = useForm<{ id: string }>({
    resolver: zodResolver(organizationIdSchema),
    defaultValues: { id: "" },
  });
  const create = useMutation({
    mutationFn: api.createOrganization,
    onSuccess: (org) => {
      connect(org);
      router.push("/agents");
    },
  });
  const existing = useMutation({
    mutationFn: api.organization,
    onSuccess: (org) => {
      connect(org);
      router.push("/agents");
    },
  });
  if (access.isPending) return <Loading label="Checking workspace settings…" />;
  if (access.isError)
    return (
      <ErrorNotice error={access.error} retry={() => void access.refetch()} />
    );
  if (protectedWorkspace) return <WorkspaceAccessScreen />;
  return (
    <>
      <PageHeading
        eyebrow="YOUR WORKSPACE"
        title={workspace ? "Workspace settings" : "A home for your agents."}
        description="Connect a development workspace to manage its agents."
      />
      {workspace && (
        <div className="notice">
          <Building2 size={18} />
          <div>
            <strong>Connected to {workspace.name}</strong>
            <p className="mono break-word">{workspace.id}</p>
          </div>
        </div>
      )}
      {workspace && (
        <Card
          title="Reviewer access"
          subtitle="Sign in once to review sensitive actions in this workspace."
        >
          <ReviewerSignIn org={workspace.id} />
        </Card>
      )}
      <div className="two-column">
        {access.data && (
          <Card
            title="Create a workspace"
            subtitle="Start fresh with an organization in your local database."
          >
            <form
              onSubmit={createForm.handleSubmit((values) =>
                create.mutate(values),
              )}
              className="form-stack"
              noValidate
            >
              <Field
                name="workspace-name"
                label="Workspace name"
                error={createForm.formState.errors.name?.message}
              >
                <input
                  id="workspace-name"
                  placeholder="My development workspace"
                  {...createForm.register("name")}
                  aria-invalid={!!createForm.formState.errors.name}
                />
              </Field>
              <Field
                name="workspace-slug"
                label="Workspace slug"
                hint="A unique name using lowercase letters, numbers, and hyphens."
                error={createForm.formState.errors.slug?.message}
              >
                <input
                  id="workspace-slug"
                  placeholder="my-workspace"
                  {...createForm.register("slug")}
                  aria-invalid={!!createForm.formState.errors.slug}
                />
              </Field>
              <ErrorNotice error={create.error} />
              <Button
                disabled={create.isPending || existing.isPending}
                type="submit"
              >
                {create.isPending ? "Creating…" : "Create workspace"}
                <ArrowRight size={16} />
              </Button>
            </form>
          </Card>
        )}
        <Card
          title="Connect an existing workspace"
          subtitle="Enter the ID for an existing development workspace."
        >
          <form
            onSubmit={connectForm.handleSubmit(({ id }) => existing.mutate(id))}
            className="form-stack"
            noValidate
          >
            <Field
              name="organization-id"
              label="Organization ID"
              hint="Paste the UUID value, not the words X-Organization-ID."
              error={connectForm.formState.errors.id?.message}
            >
              <input
                id="organization-id"
                className="mono"
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                {...connectForm.register("id")}
                aria-invalid={!!connectForm.formState.errors.id}
              />
            </Field>
            <ErrorNotice error={existing.error} />
            <Button
              variant="outline"
              disabled={existing.isPending || create.isPending}
              type="submit"
            >
              <Link2 size={16} />
              {existing.isPending ? "Checking workspace…" : "Connect workspace"}
            </Button>
          </form>
        </Card>
      </div>
      {access.data && (
        <p className="subtle-note">
          Workspace sign-in is disabled in this development environment.
        </p>
      )}
    </>
  );
}
