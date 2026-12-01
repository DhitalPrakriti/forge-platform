import { request } from "./client";
import type {
  KnowledgeDocument,
  KnowledgeResult,
  Agent,
  Policy,
  Approval,
  ModelCall,
  ModelHealth,
  Organization,
  Run,
  RunEvent,
  RunRequest,
  Version,
  VersionInput,
  Tool,
  ToolCall,
  ToolName,
  MCPDiscoveredTool,
} from "./types";
const json = (body: unknown): RequestInit => ({
  method: "POST",
  body: JSON.stringify(body),
});
const id = encodeURIComponent;
export const api = {
  publication: (org: string, versionId: string) =>
    request<{ enabled: boolean; publication_id: string | null }>(
      `/agent-versions/${id(versionId)}/publication`,
      org,
    ),
  publish: (org: string, versionId: string, title: string) =>
    request<{ publication_id: string }>(
      `/agent-versions/${id(versionId)}/publication`,
      org,
      json({ title }),
    ),
  unpublish: (org: string, versionId: string) =>
    request(`/agent-versions/${id(versionId)}/publication`, org, {
      method: "DELETE",
    }),
  chatInfo: (publicationId: string) =>
    request<{ title: string }>(`/public/chat/${id(publicationId)}`),
  sendChat: (publicationId: string, message: string) =>
    request<{ receipt: string }>(
      `/public/chat/${id(publicationId)}`,
      undefined,
      json({ message }),
    ),
  chatResult: (publicationId: string, receipt: string) =>
    request<{ status: "pending" | "completed" | "failed"; reply?: string }>(
      `/public/chat/${id(publicationId)}/${id(receipt)}`,
    ),
  workspaceAccess: () =>
    request<{ sign_in_required: boolean }>("/workspace/access"),
  signInWorkspace: (workspace: string, username: string, password: string) =>
    request<Organization>(
      "/workspace/session",
      undefined,
      json({ workspace, username, password }),
    ),
  reviewerInvitation: (invitation: string) =>
    request<{ organization_id: string; organization_name: string }>(
      "/reviewer/invitation",
      undefined,
      json({ invitation }),
    ),
  createReviewer: (invitation: string, username: string, password: string) =>
    request<{ organization_id: string; username: string }>(
      "/reviewer/account",
      undefined,
      json({ invitation, username, password }),
    ),
  reviewerSession: (org: string) =>
    request<{
      configured: boolean;
      signed_in: boolean;
      username: string | null;
    }>("/reviewer/session", org),
  signInReviewer: (org: string, username: string, password: string) =>
    request("/reviewer/session", org, json({ username, password })),
  signOutReviewer: (org: string) =>
    request("/reviewer/session", org, { method: "DELETE" }),
  runs: (org: string, offset = 0) =>
    request<Run[]>(`/runs?limit=20&offset=${offset}`, org),
  versionRuns: (org: string, versionId: string, offset = 0, limit = 20) =>
    request<Run[]>(
      `/agent-versions/${id(versionId)}/runs?limit=${limit}&offset=${offset}`,
      org,
    ),
  documents: (org: string, offset = 0) =>
    request<KnowledgeDocument[]>(
      `/knowledge/documents?limit=100&offset=${offset}`,
      org,
    ),
  uploadDocument: (
    org: string,
    body: { title: string; filename: string; content_base64: string },
  ) => request<KnowledgeDocument>("/knowledge/documents", org, json(body)),
  searchDocuments: (org: string, document_ids: string[], query: string) =>
    request<KnowledgeResult>(
      "/knowledge/search",
      org,
      json({ document_ids, query }),
    ),

  modelHealth: (org: string) => request<ModelHealth[]>("/models/health", org),
  mcpServers: (org: string) =>
    request<
      {
        name: string;
        label?: string;
        token_label?: string;
        workspace_managed?: boolean;
        requires_token?: boolean;
        connected?: boolean;
      }[]
    >("/mcp/servers", org),
  connectMcp: (org: string, server: string, token: string) =>
    request(
      `/mcp/integrations/${id(server)}`,
      org,
      json({ token: token || null }),
    ),
  disconnectMcp: (org: string, server: string) =>
    request(`/mcp/integrations/${id(server)}`, org, { method: "DELETE" }),
  discoverMcp: (org: string, server: string) =>
    request<MCPDiscoveredTool[]>(`/mcp/servers/${id(server)}/tools`, org),
  registerMcp: (org: string, server: string, tool: MCPDiscoveredTool) =>
    request<Tool>(
      "/mcp/tools",
      org,
      json({
        server,
        remote_name: tool.tool.name,
        fingerprint: tool.fingerprint,
      }),
    ),
  cancelRun: (org: string, runId: string) =>
    request<Run>(`/runs/${id(runId)}/cancel`, org, { method: "POST" }),
  retryRun: (org: string, runId: string, key: string) =>
    request<Run>(`/runs/${id(runId)}/retry`, org, {
      method: "POST",
      headers: { "Idempotency-Key": key },
    }),
  policies: (org: string) => request<Policy[]>("/policies?limit=100", org),
  registerPolicy: (org: string) =>
    request<Policy>("/policies", org, { method: "POST" }),
  approvals: (org: string, runId: string) =>
    request<Approval[]>(`/approvals?run_id=${id(runId)}&limit=100`, org),
  decideApproval: (
    org: string,
    approvalId: string,
    verdict: "approve" | "deny",
    reason: string,
  ) =>
    request<Approval>(`/approvals/${id(approvalId)}/${verdict}`, org, {
      ...json({ reason }),
    }),
  resumeRun: (org: string, runId: string) =>
    request<Run>(`/runs/${id(runId)}/resume`, org, {
      method: "POST",
    }),
  tools: (org: string) => request<Tool[]>("/tools?limit=100", org),
  registerTool: (org: string, name: ToolName) =>
    request<Tool>("/tools", org, json({ name, version: "1.0.0" })),
  patchTool: (org: string, toolId: string, status: Tool["status"]) =>
    request<Tool>(`/tools/${id(toolId)}`, org, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  toolCalls: (org: string, runId: string) =>
    request<ToolCall[]>(`/runs/${id(runId)}/tool-calls?limit=100`, org),
  health: () => request<{ status: string }>("/health/ready"),
  createOrganization: (body: { name: string; slug: string }) =>
    request<Organization>("/organizations", undefined, json(body)),
  organization: (org: string) =>
    request<Organization>("/organizations/current", org),
  agents: (org: string, offset = 0, status: Agent["status"] = "ACTIVE") =>
    request<Agent[]>(`/agents?limit=20&offset=${offset}&status=${status}`, org),
  agent: (org: string, agentId: string) =>
    request<Agent>(`/agents/${id(agentId)}`, org),
  setAgentStatus: (org: string, agentId: string, status: Agent["status"]) =>
    request<Agent>(`/agents/${id(agentId)}`, org, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  createAgent: (
    org: string,
    body: { name: string; slug: string; description: string },
  ) => request<Agent>("/agents", org, json(body)),
  versions: (org: string, agentId: string, offset = 0) =>
    request<Version[]>(
      `/agents/${id(agentId)}/versions?limit=20&offset=${offset}`,
      org,
    ),
  version: (org: string, agentId: string, versionId: string) =>
    request<Version>(`/agents/${id(agentId)}/versions/${id(versionId)}`, org),
  createVersion: (org: string, agentId: string, body: VersionInput) =>
    request<Version>(`/agents/${id(agentId)}/versions`, org, json(body)),
  archive: (org: string, versionId: string) =>
    request<Version>(`/agent-versions/${id(versionId)}/archive`, org, {
      method: "POST",
    }),
  createRun: (org: string, body: RunRequest, key: string) =>
    request<Run>("/runs", org, {
      ...json(body),
      headers: { "Idempotency-Key": key },
    }),
  run: (org: string, runId: string) => request<Run>(`/runs/${id(runId)}`, org),
  events: (org: string, runId: string, after = -1) =>
    request<RunEvent[]>(
      `/runs/${id(runId)}/events?limit=100&after=${after}`,
      org,
    ),
  modelCalls: (org: string, runId: string) =>
    request<ModelCall[]>(`/runs/${id(runId)}/model-calls`, org),
};
