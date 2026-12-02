import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

import { adminClient } from "@/lib/supabase/admin";

import { roleInProject, type ProjectRole } from "@/lib/plans";

import { displayName } from "@/lib/code/shared";


// ==========================================
// SHARED TEAMSKI CODE: SERVER HELPERS
// ==========================================

export const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const NEEDS_MIGRATION = {
  error: "Run supabase/migrations/0039_shared_code.sql to share Teamski Code sessions.",
  needsMigration: true,
};

export const missingTable = (error: { code?: string } | null) =>
  error?.code === "42P01" || error?.code === "PGRST205";

export type Room = {
  id: string;
  project_id: string;
  host_user_id: string;
  device_id: string;
  requested_by: string | null;
  title: string;
  folder_name: string;
  status: "requested" | "live" | "declined" | "closed";
  remote_mode: "ask" | "auto-edit";
  state: unknown;
  state_version: number;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
};


export async function signedIn() {
  const db = await createClient();

  const {
    data: { user },
  } = await db.auth.getUser();

  return { db: db as unknown as SupabaseClient, user };
}


export function admin() {
  return adminClient() as unknown as SupabaseClient | null;
}


export function roleIn(db: SupabaseClient, projectId: string, userId: string): Promise<ProjectRole | null> {
  return roleInProject(db, projectId, userId);
}


export async function loadRoom(service: SupabaseClient, id: string) {
  if (!uuidRegex.test(id)) return { room: null, error: null };

  const { data, error } = await service.from("code_rooms").select("*").eq("id", id).maybeSingle();

  return { room: (data as Room | null) ?? null, error };
}


// People's names for display, by id.
export async function namesFor(service: SupabaseClient, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();

  if (!unique.length) return names;

  const { data } = await service
    .from("profiles")
    .select("id, display_name, username, email")
    .in("id", unique);

  for (const profile of (data ?? []) as { id: string; display_name: string | null; username: string | null; email: string | null }[]) {
    names.set(profile.id, displayName(profile));
  }

  return names;
}


export function fail(error: string, status: number) {
  return Response.json({ error }, { status });
}
