"use client";

import { createContext, useContext } from "react";

export type Role = "owner" | "admin" | "editor" | "viewer";
export type WorkspaceInfo = {
  id: string;
  name: string;
  role: Role;
  personal: boolean;
  plan: {
    id: string;
    name: string;
    priceMonthly: number;
    emailsPerMonth: number | null;
    seats: number | null;
    features: { api: boolean; abTesting: boolean; customDomain: boolean; webhooks: boolean };
  };
  billing: { enabled: boolean; status: string | null; periodEnd: string | null };
  usage: { sent: number; members: number };
};

export const WorkspaceCtx = createContext<{ ws: WorkspaceInfo | null; reload: () => void }>({ ws: null, reload: () => {} });
export const useWorkspace = () => useContext(WorkspaceCtx).ws;
export const useWorkspaceReload = () => useContext(WorkspaceCtx).reload;
const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };
export const can = (ws: WorkspaceInfo | null, min: Role) => !ws || RANK[ws.role] >= RANK[min];
