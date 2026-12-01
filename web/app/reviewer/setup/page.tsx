"use client";

import { PasswordInput } from "@/components/ui/password-input";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, ErrorNotice, Field } from "@/components/ui/shared";
import { api } from "@/lib/api/forge";

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function readInvitation() {
  return (
    new URLSearchParams(window.location.hash.slice(1)).get("invitation") ?? ""
  );
}

export default function ReviewerSetupPage() {
  const invitation = useSyncExternalStore(subscribe, readInvitation, () => "");
  const [created, setCreated] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [username, setUsername] = useState("reviewer");
  const details = useQuery({
    queryKey: ["reviewer-invitation"],
    queryFn: () => api.reviewerInvitation(invitation),
    enabled: Boolean(invitation) && !created,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  return (
    <Card title="Set up reviewer access">
      {created ? (
        <p role="status">
          Reviewer account created. Sign in under{" "}
          <Link href="/workspace">Workspace settings</Link>.
        </p>
      ) : (
        <>
          <ErrorNotice error={details.error || error} />
          {invitation === "" && (
            <p>Open the setup link issued for your workspace.</p>
          )}
          {details.isFetching && <p role="status">Checking invitation…</p>}
          {details.data && (
            <form
              className="form-stack"
              onSubmit={async (event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const data = new FormData(form);
                form.reset();
                setPending(true);
                setError(null);
                try {
                  await api.createReviewer(
                    invitation,
                    username,
                    String(data.get("password")),
                  );
                  const { pathname, search } = window.location;
                  window.history.replaceState(null, "", pathname + search);
                  setCreated(true);
                } catch (failure) {
                  setError(failure);
                } finally {
                  setPending(false);
                }
              }}
            >
              <p>Workspace {details.data.organization_name}</p>
              <Field label="Reviewer username" name="reviewer-username">
                <input
                  id="reviewer-username"
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  pattern={String.raw`[a-zA-Z0-9_.\-]{1,80}`}
                  required
                />
              </Field>
              <Field label="New reviewer password" name="reviewer-password">
                <PasswordInput
                  id="reviewer-password"
                  name="password"

                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                />
              </Field>
              <Button type="submit" disabled={pending}>
                {pending ? "Creating account…" : "Create reviewer account"}
              </Button>
            </form>
          )}
        </>
      )}
    </Card>
  );
}
