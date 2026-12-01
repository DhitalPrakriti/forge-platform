"use client";

import { PasswordInput } from "@/components/ui/password-input";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2 } from "lucide-react";
import { api } from "@/lib/api/forge";
import { ReviewerSignIn } from "../approvals/reviewer-sign-in";
import { useWorkspace } from "../layout/providers";
import { Button } from "../ui/button";
import { Card, ErrorNotice, Field, Loading, PageHeading } from "../ui/shared";

export function WorkspaceAccessScreen() {
  const { workspace, connect } = useWorkspace();
  const router = useRouter();
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const session = useQuery({
    queryKey: [workspace?.id, "reviewer-session"],
    queryFn: () => api.reviewerSession(workspace!.id),
    enabled: Boolean(workspace),
  });
  const signedIn = !session.isError && session.data?.signed_in === true;

  return (
    <>
      <PageHeading
        eyebrow="Workspace access"
        title={signedIn ? "Workspace settings" : "Sign in to FORGE"}
        description={
          signedIn
            ? "Manage the workspace you use to build and run agents."
            : "Access your workspace’s agents, integrations, and run history."
        }
      />
      <div className="workspace-access-panel">
        {workspace && signedIn && (
          <Card title={workspace.name} subtitle={workspace.slug}>
            <ReviewerSignIn org={workspace.id} workspaceAccess />
            <details className="json-details">
              <summary>Workspace details</summary>
              <p className="mono break-word">Workspace ID {workspace.id}</p>
            </details>
          </Card>
        )}
        {workspace && session.isPending ? (
          <Loading label="Checking workspace access…" />
        ) : (
          <Card title={signedIn ? "Switch workspace" : "Workspace sign-in"}>
            <form
              key={workspace?.id || "sign-in"}
              className="form-stack"
              onSubmit={async (event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const fields = new FormData(form);
                const workspaceName = String(fields.get("workspace"))
                  .trim()
                  .toLowerCase();
                const username = String(fields.get("username")).trim();
                form.querySelector<HTMLInputElement>(
                  '[name="password"]',
                )!.value = "";
                setPending(true);
                setError(null);
                try {
                  const org = await api.signInWorkspace(
                    workspaceName,
                    username,
                    String(fields.get("password")),
                  );
                  client.removeQueries({
                    predicate: (query) =>
                      query.queryKey[1] === "reviewer-session",
                  });
                  client.setQueryData([org.id, "reviewer-session"], {
                    configured: true,
                    signed_in: true,
                    username,
                  });
                  connect(org);
                  router.push("/agents");
                } catch (failure) {
                  setError(failure);
                } finally {
                  setPending(false);
                }
              }}
            >
              <Field
                name="workspace-sign-in-name"
                label="Workspace name"
                hint="The short name for your workspace, such as forge-development."
              >
                <input
                  id="workspace-sign-in-name"
                  name="workspace"
                  placeholder="forge-development"
                  defaultValue={signedIn ? "" : workspace?.slug}
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={100}
                  required
                />
              </Field>
              <Field name="workspace-sign-in-user" label="Username">
                <input
                  id="workspace-sign-in-user"
                  name="username"
                  defaultValue="reviewer"
                  autoComplete="username"
                  maxLength={80}
                  required
                />
              </Field>
              <Field name="workspace-sign-in-password" label="Password">
                <PasswordInput
                  id="workspace-sign-in-password"
                  name="password"

                  autoComplete="current-password"
                  maxLength={128}
                  required
                />
              </Field>
              <ErrorNotice error={error} />
              <Button type="submit" disabled={pending}>
                {pending ? "Signing in…" : "Sign in"}
                <ArrowRight size={16} aria-hidden="true" />
              </Button>
            </form>
            {!signedIn && (
              <div className="notice workspace-invitation-note">
                <Building2 size={18} aria-hidden="true" />
                <span>
                  New to this workspace? Ask its operator for a setup
                  invitation.
                </span>
              </div>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
