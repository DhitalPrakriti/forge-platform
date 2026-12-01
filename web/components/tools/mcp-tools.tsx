"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/forge";
import type { MCPDiscoveredTool, Tool } from "@/lib/api/types";
import { Button } from "../ui/button";
import { Badge, Card, ErrorNotice, JsonDetails, Loading } from "../ui/shared";

export function McpTools({ org }: { org: string; tools: Tool[] }) {
  const [server, setServer] = useState("");
  const client = useQueryClient();
  const [connectionError, setConnectionError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [replacingToken, setReplacingToken] = useState(false);
  const servers = useQuery({
    queryKey: [org, "mcp-servers"],
    queryFn: () => api.mcpServers(org),
  });
  const selected = servers.data?.find((item) => item.name === server);
  const discovered = useQuery({
    queryKey: [org, "mcp-discovery", server],
    queryFn: () => api.discoverMcp(org, server),
    enabled: false,
  });
  const register = useMutation({
    mutationFn: (tool: MCPDiscoveredTool) => api.registerMcp(org, server, tool),
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: [org, "tools"] }),
  });
  async function updateConnection(token?: string) {
    setSaving(true);
    setConnectionError(null);
    try {
      if (token === undefined) await api.disconnectMcp(org, server);
      else await api.connectMcp(org, server, token);
      client.resetQueries({ queryKey: [org, "mcp-discovery", server] });
      register.reset();
      await servers.refetch();
      setReplacingToken(false);
    } catch (error) {
      setConnectionError(error);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card
      title="Connect tools with MCP"
      subtitle="Discover tools, review what they do, then add selected revisions to your agent."
    >
      <div className="form-stack">
        <p className="muted">
          Choose an approved server and register the tools your agent needs.
          FORGE requests approval in the run page when the tool policy requires
          it.
        </p>
        <ErrorNotice
          error={
            servers.error ||
            discovered.error ||
            register.error ||
            connectionError
          }
        />
        {servers.isPending && <Loading />}
        {servers.data?.length === 0 && (
          <p className="inset-note">
            No MCP servers configured yet. Set FORGE_MCP_SERVERS on the API and
            worker using the MCP setup section in the repository README, then
            restart them.
          </p>
        )}
        <label htmlFor="mcp-server">MCP server</label>
        <select
          id="mcp-server"
          value={server}
          onChange={(e) => {
            setServer(e.target.value);
            setReplacingToken(false);
            register.reset();
            setConnectionError(null);
          }}
          disabled={saving || register.isPending || discovered.isFetching}
        >
          <option value="">Choose a server</option>
          {servers.data?.map((item) => (
            <option key={item.name} value={item.name}>
              {item.label || item.name}
            </option>
          ))}
        </select>
        {selected?.workspace_managed && (
          <div className="inset-note">
            <p role="status">
              {selected.connected
                ? "Connected to this workspace"
                : "Disconnected"}
            </p>
            {selected.connected &&
              selected.requires_token &&
              !replacingToken && (
                <p>
                  Discover tools uses the saved credential for this workspace.
                </p>
              )}
            {(!selected.connected || replacingToken) && (
              <form
                className="form-stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const credential = String(
                    new FormData(form).get("token") ?? "",
                  );
                  form.reset();
                  void updateConnection(credential);
                }}
              >
                {selected.requires_token && (
                  <>
                    <label htmlFor="mcp-token">
                      {selected.token_label || "Integration token"}
                    </label>
                    <input
                      id="mcp-token"
                      name="token"
                      type="password"
                      autoComplete="off"
                      required
                      minLength={8}
                      maxLength={4096}
                    />
                    {replacingToken && (
                      <p>
                        After replacing the credential, register new tool
                        revisions and select them on a new agent version.
                      </p>
                    )}
                  </>
                )}
                <div className="actions">
                  <Button type="submit" disabled={saving}>
                    {replacingToken
                      ? "Save replacement"
                      : "Connect to workspace"}
                  </Button>
                  {replacingToken && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving}
                      onClick={() => {
                        setReplacingToken(false);
                        setConnectionError(null);
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              </form>
            )}
            {selected.connected &&
              selected.requires_token &&
              !replacingToken && (
                <Button
                  variant="outline"
                  disabled={
                    saving || discovered.isFetching || register.isPending
                  }
                  onClick={() => setReplacingToken(true)}
                >
                  Replace credential
                </Button>
              )}
            {selected.connected && (
              <Button
                variant="outline"
                disabled={saving || discovered.isFetching || register.isPending}
                onClick={() => void updateConnection()}
              >
                Disconnect
              </Button>
            )}
          </div>
        )}
        {server === "restaurant-demo" && (
          <div className="inset-note">
            <strong>Restaurant demo · no real bookings</strong>
            <p>
              Discover and register the six capabilities below, then select them
              on a new Restaurant Assistant version. They share one local demo
              restaurant: availability, reservations, cancellations, and
              waitlists.
            </p>
            <p>
              Use fictional guest names. Ask the agent to check a specific date
              and party size first, then confirm a time before booking. Every
              tool call still requires your approval. A waitlist entry is not a
              reservation.
            </p>
          </div>
        )}
        <Button
          disabled={
            !server ||
            saving ||
            discovered.isFetching ||
            (selected?.workspace_managed && !selected.connected)
          }
          onClick={() => void discovered.refetch()}
        >
          {discovered.isFetching ? "Discovering…" : "Discover tools"}
        </Button>
        {discovered.data?.length === 0 && (
          <p>No tools advertised by this server.</p>
        )}
        {discovered.data?.map((item) => (
          <div className="inset-note" key={item.tool.name}>
            <strong>{item.tool.name}</strong>
            <p>{item.tool.description}</p>
            <Badge>APPROVAL REQUIRED</Badge>
            <JsonDetails
              label="Review input and output schemas"
              value={item.tool}
            />
            <Button
              disabled={register.isPending}
              onClick={() => register.mutate(item)}
            >
              Register {item.tool.name}
            </Button>
          </div>
        ))}
        {register.data && (
          <p role="status">
            Tool registered. Clone your agent version and select this tool under
            tool permissions.
          </p>
        )}
      </div>
    </Card>
  );
}
