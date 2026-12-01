import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, test, vi } from "vitest";
import { McpTools } from "../components/tools/mcp-tools";
import { api } from "../lib/api/forge";
import type { Tool } from "../lib/api/types";

function show() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <McpTools org="org" tools={[]} />
    </QueryClientProvider>,
  );
}

test("explains setup when no servers are configured", async () => {
  vi.spyOn(api, "mcpServers").mockResolvedValue([]);
  show();
  expect(
    await screen.findByText(/No MCP servers configured/),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Discover tools" })).toBeDisabled();
  vi.restoreAllMocks();
});

test("discovers and registers only the reviewed fingerprint", async () => {
  const item = {
    tool: {
      name: "inspect",
      description: "Inspect code",
      inputSchema: { type: "object" },
    },
    fingerprint: "reviewed-fingerprint",
  };
  vi.spyOn(api, "mcpServers").mockResolvedValue([{ name: "code" }]);
  vi.spyOn(api, "discoverMcp").mockResolvedValue([item]);
  const register = vi
    .spyOn(api, "registerMcp")
    .mockResolvedValue({ name: "mcp_inspect" } as Tool);
  show();
  await screen.findByRole("option", { name: "code" });
  fireEvent.change(screen.getByLabelText("MCP server"), {
    target: { value: "code" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Discover tools" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Register inspect" }),
  );
  await waitFor(() =>
    expect(register).toHaveBeenCalledWith("org", "code", item),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Clone your agent version",
  );
  vi.restoreAllMocks();
});

test("restaurant connection explains simulation before tools are registered", async () => {
  vi.spyOn(api, "mcpServers").mockResolvedValue([{ name: "restaurant-demo" }]);
  show();
  await screen.findByRole("option", { name: "restaurant-demo" });
  fireEvent.change(screen.getByLabelText("MCP server"), {
    target: { value: "restaurant-demo" },
  });
  expect(
    screen.getByText("Restaurant demo · no real bookings"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/A waitlist entry is not a reservation/),
  ).toBeInTheDocument();
  vi.restoreAllMocks();
});

test("connects a workspace integration before enabling discovery", async () => {
  const template = {
    name: "helpdesk",
    workspace_managed: true,
    requires_token: true,
  };
  const servers = vi
    .spyOn(api, "mcpServers")
    .mockResolvedValue([{ ...template, connected: false }]);
  const connect = vi.spyOn(api, "connectMcp").mockImplementation(async () => {
    servers.mockResolvedValue([{ ...template, connected: true }]);
    return { connected: true };
  });
  show();
  await screen.findByRole("option", { name: "helpdesk" });
  fireEvent.change(screen.getByLabelText("MCP server"), {
    target: { value: "helpdesk" },
  });
  const discover = screen.getByRole("button", { name: "Discover tools" });
  expect(discover).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Integration token"), {
    target: { value: "disposable-token" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Connect to workspace" }));
  await waitFor(() => expect(discover).toBeEnabled());
  expect(connect).toHaveBeenCalledWith("org", "helpdesk", "disposable-token");
  expect(screen.queryByLabelText("Integration token")).not.toBeInTheDocument();
  const discoverMcp = vi.spyOn(api, "discoverMcp").mockResolvedValue([]);
  fireEvent.click(discover);
  await screen.findByText("No tools advertised by this server.");
  fireEvent.click(discover);
  await waitFor(() => expect(discoverMcp).toHaveBeenCalledTimes(2));
  expect(connect).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Replace credential" }));
  expect(screen.getByLabelText("Integration token")).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByLabelText("Integration token")).not.toBeInTheDocument();
  vi.restoreAllMocks();
});
