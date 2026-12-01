"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { api } from "@/lib/api/forge";
import { Button } from "../ui/button";
import { Card, ErrorNotice, Field } from "../ui/shared";

export function PublicationPanel({
  org,
  versionId,
  eligible,
}: {
  org: string;
  versionId: string;
  eligible: boolean;
}) {
  const client = useQueryClient();
  const queryKey = [org, "publication", versionId];
  const publication = useQuery({
    queryKey,
    queryFn: () => api.publication(org, versionId),
  });
  const [copied, setCopied] = useState(false);
  const change = useMutation({
    mutationFn: (title: string | null) =>
      title === null
        ? api.unpublish(org, versionId)
        : api.publish(org, versionId, title),
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  const publicationId = publication.data?.publication_id;
  if (publication.isError) return <ErrorNotice error={publication.error} />;
  if (!publication.data?.enabled) return null;
  return (
    <Card title="Customer chat">
      <ErrorNotice error={change.error} />
      {publicationId ? (
        <div className="actions">
          <Button asChild>
            <Link href={`/demo/${publicationId}`}>Open website demo</Link>
          </Button>
          <Button
            variant="outline"
            onClick={async () => {
              try {
                const src = new URL(
                  `/embed/${publicationId}`,
                  window.location.origin,
                );
                await navigator.clipboard.writeText(
                  `<iframe src="${src}" title="Customer chat" width="380" height="560"></iframe>`,
                );
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? "Embed code copied" : "Copy embed code"}
          </Button>
          <Button
            variant="outline"
            disabled={change.isPending}
            onClick={() => change.mutate(null)}
          >
            Unpublish
          </Button>
        </div>
      ) : eligible ? (
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate(
              String(new FormData(event.currentTarget).get("title")),
            );
          }}
        >
          <p>
            Anyone with the link can chat with this version. Use only public
            information in its instructions.
          </p>
          <Field name="customer-chat-title" label="Chat name">
            <input
              id="customer-chat-title"
              name="title"
              required
              maxLength={80}
              placeholder="Restaurant Concierge"
            />
          </Field>
          <Button type="submit" disabled={change.isPending}>
            Publish chat
          </Button>
        </form>
      ) : (
        <p>
          Publish a runnable version with public information in its
          instructions. Customer chat supports versions without tools,
          documents, or fallback models.
        </p>
      )}
    </Card>
  );
}
