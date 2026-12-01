"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/forge";
import { Button } from "../ui/button";
import { ErrorNotice } from "../ui/shared";

export function CustomerChat({ publicationId }: { publicationId: string }) {
  const info = useQuery({
    queryKey: ["public-chat", publicationId],
    queryFn: () => api.chatInfo(publicationId),
    retry: false,
  });
  const [turns, setTurns] = useState<{ message: string; reply?: string }[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  return (
    <main className="customer-chat">
      <header>
        <p className="eyebrow">Customer chat</p>
        <h1>{info.data?.title || "Assistant"}</h1>
      </header>
      <div className="customer-chat-log" role="log" aria-label="Messages">
        {turns.length === 0 && <p>How can I help today?</p>}
        {turns.map((turn, index) => (
          <div className="customer-chat-turn" key={index}>
            <p>
              <strong>You</strong>
              <br />
              {turn.message}
            </p>
            {turn.reply && (
              <p>
                <strong>Assistant</strong>
                <br />
                {turn.reply}
              </p>
            )}
          </div>
        ))}
        {pending && <p role="status">Getting a reply…</p>}
      </div>
      <ErrorNotice error={info.error || error} />
      <form
        className="customer-chat-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (pending) return;
          const form = event.currentTarget;
          const message = String(new FormData(form).get("message")).trim();
          if (!message) return;
          form.reset();
          setPending(true);
          setError(null);
          setTurns((items) => [...items, { message }]);
          try {
            const { receipt } = await api.sendChat(publicationId, message);
            for (let attempt = 0; attempt < 90; attempt++) {
              const result = await api.chatResult(publicationId, receipt);
              if (result.status === "completed" && result.reply) {
                const reply = result.reply;
                setTurns((items) => [
                  ...items.slice(0, -1),
                  { message, reply },
                ]);
                return;
              }
              if (result.status === "failed") break;
              await new Promise((resolve) => setTimeout(resolve, 1000));
            }
            throw new Error("The assistant couldn’t reply. Please try again.");
          } catch (failure) {
            setError(failure);
          } finally {
            setPending(false);
          }
        }}
      >
        <label className="sr-only" htmlFor="customer-message">
          Message
        </label>
        <input
          id="customer-message"
          name="message"
          placeholder="Ask a question"
          maxLength={1000}
          required
          disabled={pending || !info.isSuccess}
        />
        <Button type="submit" disabled={pending || !info.isSuccess}>
          Send
        </Button>
      </form>
    </main>
  );
}
