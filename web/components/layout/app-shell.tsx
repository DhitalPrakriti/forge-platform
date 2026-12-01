"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Activity,
  ArrowUpRight,
  Bot,
  Boxes,
  ChevronsUpDown,
  LayoutDashboard,
  Play,
  Settings2,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import type { ReactNode } from "react";
import { api } from "@/lib/api/forge";
import { useWorkspace } from "./providers";
import { Badge, ErrorNotice, Loading } from "../ui/shared";
const navigation = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/runs", label: "Runs", icon: Play },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen },
  { href: "/tools", label: "Tools", icon: Wrench },
  { href: "/workspace", label: "Workspace", icon: Settings2 },
];
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname.startsWith("/embed/") || pathname.startsWith("/demo/"))
    return children;
  return <ConsoleShell>{children}</ConsoleShell>;
}

function ConsoleShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { workspace, workspaces, select, hydrated, storageWarning } =
    useWorkspace();
  const access = useQuery({
    queryKey: ["workspace-access"],
    queryFn: api.workspaceAccess,
  });
  const signInRequired = access.data?.sign_in_required === true;
  const session = useQuery({
    queryKey: [workspace?.id, "reviewer-session"],
    queryFn: () => api.reviewerSession(workspace!.id),
    enabled: signInRequired && Boolean(workspace),
    refetchInterval: 60_000,
  });
  const isAccessPage =
    pathname === "/workspace" || pathname === "/reviewer/setup";
  const health = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    refetchInterval: 15_000,
  });
  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <aside className="sidebar">
        <Link href="/" className="brand" aria-label="FORGE home">
          <span className="brand-symbol">
            <Boxes size={23} />
          </span>
          FORGE<span className="brand-dot">CONSOLE</span>
        </Link>
        <div className="sidebar-caption">CONTROL PLANE</div>
        <nav aria-label="Main navigation">
          {navigation.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`nav-link ${(href === "/" ? pathname === href : pathname.startsWith(href)) ? "active" : ""}`}
              aria-current={
                (href === "/" ? pathname === href : pathname.startsWith(href))
                  ? "page"
                  : undefined
              }
            >
              <Icon size={18} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-future">
          <ShieldCheck size={19} />
          <strong>Built for accountable agents</strong>
          <p>
            Refund approvals are available in each run. Evaluations and
            deployments arrive later.
          </p>
          <span className="tiny-label">EVALUATE → RELEASE → DEPLOY</span>
        </div>
        <div className="sidebar-bottom">
          <span className="status-dot" />
          FORGE<span className="mono">v0.1</span>
        </div>
      </aside>
      <div className="main-column">
        <div className="topbar">
          <div className="workspace-select">
            <label htmlFor="workspace-select">
              <Boxes size={17} />
              <span className="sr-only">Active workspace</span>
            </label>
            <select
              id="workspace-select"
              value={workspace?.id || ""}
              onChange={(event) => {
                select(event.target.value || null);
                router.push("/");
              }}
            >
              <option value="">Choose a workspace</option>
              {workspaces.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name}
                </option>
              ))}
            </select>
            <ChevronsUpDown size={13} />
          </div>
          <div className="topbar-right">
            <span className={`health ${health.isError ? "health-error" : ""}`}>
              <Activity size={15} />
              {health.isPending
                ? "Checking API"
                : health.isError
                  ? "API unavailable"
                  : "API ready"}
            </span>
            {!signInRequired && <Badge>LOCAL</Badge>}
            {!signInRequired && (
              <a
                href="http://127.0.0.1:8000/docs"
                target="_blank"
                rel="noreferrer"
                className="docs-link"
              >
                API docs
                <ArrowUpRight size={14} />
              </a>
            )}
          </div>
        </div>
        <main id="main" className="main-content">
          <div className="context-bar" aria-label="Current location">
            <span>Control plane</span>
            <span aria-hidden="true">/</span>
            <strong>
              {navigation.find(
                (item) => item.href !== "/" && pathname.startsWith(item.href),
              )?.label || "Overview"}
            </strong>
            {workspace && (
              <span className="context-environment">{workspace.name}</span>
            )}
          </div>
          {storageWarning && (
            <p role="status" className="notice">
              Browser storage is unavailable. Workspace selection lasts only for
              this visit.
            </p>
          )}
          {!hydrated || (access.isPending && !isAccessPage) ? (
            <Loading label="Preparing your workspace…" />
          ) : isAccessPage ? (
            <div key={workspace?.id || "no-workspace"}>{children}</div>
          ) : access.isError ? (
            <ErrorNotice
              error={access.error}
              retry={() => void access.refetch()}
            />
          ) : signInRequired && workspace && session.isPending ? (
            <Loading label="Checking workspace access…" />
          ) : signInRequired &&
            (session.isError || !session.data?.signed_in) ? (
            <div className="notice">
              <Link href="/workspace">Sign in to open a workspace</Link>
            </div>
          ) : (
            <div key={workspace?.id || "no-workspace"}>{children}</div>
          )}
        </main>
        <footer className="footer">
          <span>FORGE / Agent operations</span>
          <span>Local console · Phase 7 backend</span>
        </footer>
      </div>
    </div>
  );
}
