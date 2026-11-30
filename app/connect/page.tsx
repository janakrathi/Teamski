import type { Metadata } from "next";

import Link from "next/link";

import Logo from "@/components/ui/Logo";

import { SITE_THEME } from "@/components/landing/Site";

import { createClient } from "@/lib/supabase/server";

import { checkAuthorizeRequest } from "@/lib/connector/oauth";

import { ROLE_LABELS, type ProjectRole } from "@/lib/plans";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Connect an AI app to Teamski",
  robots: { index: false, follow: false },
};


// ==========================================
// "ALLOW CLAUDE INTO THIS PROJECT?"
// ==========================================
//
// Where an AI app sends someone to connect Teamski.
// The proxy has already made them sign in. They see
// which app is asking, where it will send them back
// to, and pick the one project it may use. Nothing is
// granted until they press Allow.
//

type Search = Record<string, string | string[] | undefined>;


function flat(search: Search) {
  const out: Record<string, string> = {};

  for (const [key, value] of Object.entries(search)) {
    if (typeof value === "string") {
      out[key] = value;
    }
  }

  return out;
}


function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main
      style={SITE_THEME}
      className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 py-12"
    >
      <div className="w-full max-w-[420px] rounded-2xl border border-white/10 bg-black/85 px-6 py-8 shadow-[0_30px_80px_rgba(0,0,0,0.6)] sm:px-7">
        <Logo size={48} className="mx-auto mb-5" />

        {children}
      </div>
    </main>
  );
}


export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const params = flat(await searchParams);

  const checked = await checkAuthorizeRequest(params);

  if (!checked.ok) {
    return (
      <Shell>
        <h1 className="text-center text-[18px] font-medium text-[var(--text)]">
          This connection link does not work
        </h1>

        <p className="mt-3 text-center text-[13px] leading-relaxed text-[var(--text-muted)]">
          {checked.error}
        </p>
      </Shell>
    );
  }

  const db = await createClient();

  const {
    data: { user },
  } = await db.auth.getUser();

  // The proxy sends signed-out visitors to /login, so
  // this is only a guard.
  if (!user) {
    return null;
  }

  const { data: memberships } = await db
    .from("project_members")
    .select("role, projects(id, name)")
    .eq("user_id", user.id);

  const projects = (
    (memberships ?? []) as unknown as {
      role: ProjectRole;
      projects: { id: string; name: string } | null;
    }[]
  )
    .filter((row) => row.projects)
    .map((row) => ({ id: row.projects!.id, name: row.projects!.name, role: row.role }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const { request } = checked;

  const back = new URL(request.redirectUri).host;

  if (projects.length === 0) {
    return (
      <Shell>
        <h1 className="text-center text-[18px] font-medium text-[var(--text)]">
          You are not in any project yet
        </h1>

        <p className="mt-3 text-center text-[13px] leading-relaxed text-[var(--text-muted)]">
          Create or join a project in Teamski first, then connect again.
        </p>

        <Link
          href="/"
          className="mt-6 block w-full rounded-lg bg-[var(--accent)] px-3 py-2.5 text-center text-[13.5px] font-medium text-[var(--bg)]"
        >
          Open Teamski
        </Link>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="text-center text-[18px] font-medium text-[var(--text)]">
        Connect {request.client.client_name} to Teamski
      </h1>

      <p className="mt-2 text-center text-[13px] leading-relaxed text-[var(--text-muted)]">
        Signed in as {user.email}. You will be sent back to{" "}
        <span className="text-[var(--text)]">{back}</span>.
      </p>

      <form method="post" action="/api/connector/authorize" className="mt-6 space-y-4">
        {Object.entries(params)
          .filter(([key]) =>
            ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state"].includes(key)
          )
          .map(([key, value]) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}

        <label className="block">
          <span className="mb-1.5 block text-[12.5px] text-[var(--text-muted)]">
            Which project may it use?
          </span>

          <select
            name="project_id"
            required
            defaultValue={projects[0].id}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2.5 text-[13.5px] text-[var(--text)]"
          >
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name} ({ROLE_LABELS[project.role] ?? project.role})
              </option>
            ))}
          </select>
        </label>

        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-3 text-[12.5px] leading-relaxed text-[var(--text-muted)]">
          <p className="text-[var(--text)]">It will be able to, as you:</p>

          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            <li>search the project&apos;s shared team memory</li>
            <li>save notes to that memory (members, admins and owners)</li>
            <li>list and read files from channels you can see</li>
          </ul>

          <p className="mt-2">
            What it reads is sent to {request.client.client_name}. It cannot see
            your messages, direct messages, keys or settings. You can disconnect
            it any time in Settings → Connections.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="submit"
            name="decision"
            value="deny"
            className="flex-1 rounded-lg border border-[var(--border)] px-3 py-2.5 text-[13.5px] text-[var(--text-muted)] transition hover:text-[var(--text)]"
          >
            Cancel
          </button>

          <button
            type="submit"
            name="decision"
            value="allow"
            className="flex-1 rounded-lg bg-[var(--accent)] px-3 py-2.5 text-[13.5px] font-medium text-[var(--bg)] transition hover:opacity-90"
          >
            Allow
          </button>
        </div>
      </form>
    </Shell>
  );
}
