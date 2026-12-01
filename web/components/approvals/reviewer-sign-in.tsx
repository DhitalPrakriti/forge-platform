"use client";
import { PasswordInput } from "@/components/ui/password-input";
import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/forge";
import { Button } from "../ui/button";
import { ErrorNotice, Field } from "../ui/shared";

export function ReviewerSignIn({
  org,
  workspaceAccess = false,
  onSignIn,
}: {
  org: string;
  workspaceAccess?: boolean;
  onSignIn?: () => void;
}) {
  const client = useQueryClient();
  const prefix = useId();
  const [username, setUsername] = useState("reviewer");
  const [password, setPassword] = useState("");
  const session = useQuery({
    queryKey: [org, "reviewer-session"],
    queryFn: () => api.reviewerSession(org),
    refetchInterval: 60_000,
  });
  const action = useMutation({
    mutationFn: (logout: boolean) =>
      logout
        ? api.signOutReviewer(org)
        : api.signInReviewer(org, username, password),
    onSuccess: async (_, logout) => {
      if (logout) {
        client.removeQueries({
          predicate: (query) =>
            query.queryKey[0] === org &&
            query.queryKey[1] !== "reviewer-session",
        });
        client.setQueryData([org, "reviewer-session"], {
          configured: true,
          signed_in: false,
          username: null,
        });
      } else {
        client.removeQueries({
          predicate: (query) =>
            query.queryKey[1] === "reviewer-session" &&
            query.queryKey[0] !== org,
        });
        await client.invalidateQueries({ queryKey: [org, "reviewer-session"] });
        onSignIn?.();
      }
    },
    onSettled: () => {
      setPassword("");
    },
  });
  return (
    <div className="form-stack">
      <ErrorNotice
        error={session.error || action.error}
        retry={() => void session.refetch()}
      />
      {session.data?.signed_in ? (
        <div className="actions">
          <p>
            Signed in as <strong>{session.data.username}</strong>
          </p>
          <Button
            variant="outline"
            disabled={action.isPending}
            onClick={() => action.mutate(true)}
          >
            Sign out
          </Button>
        </div>
      ) : session.data?.configured ? (
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            action.mutate(false);
          }}
        >
          <p>
            {workspaceAccess
              ? "Sign in to open this workspace. Your session lasts eight hours."
              : "Sign in to review sensitive actions. Your session lasts eight hours across pages and runs."}
          </p>
          <Field name={`${prefix}-username`} label="Reviewer username">
            <input
              id={`${prefix}-username`}
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={80}
              required
            />
          </Field>
          <Field name={`${prefix}-password`} label="Reviewer password">
            <PasswordInput
              id={`${prefix}-password`}

              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              maxLength={128}
              required
            />
          </Field>
          <Button
            type="submit"
            disabled={action.isPending || !username || !password}
          >
            {action.isPending
              ? "Signing in…"
              : workspaceAccess
                ? "Sign in to workspace"
                : "Sign in as reviewer"}
          </Button>
        </form>
      ) : session.data && workspaceAccess ? (
        <p className="inset-note">
          Ask the platform operator for a workspace setup invitation.
        </p>
      ) : session.data ? (
        <p className="inset-note">
          Reviewer sign-in is not set up. In the project terminal, run{" "}
          <code>./reviewer-account</code> once to choose your username,
          workspace and password. Then refresh this page.
        </p>
      ) : (
        <p>Checking reviewer session…</p>
      )}
    </div>
  );
}
