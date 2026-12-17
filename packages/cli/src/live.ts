import type { Bundle } from "./build.js";
import { CoreClient, CoreError } from "./core.js";
import { CliError } from "./log.js";
import { packProject } from "./pack.js";
import type { Project } from "./project.js";

export interface DevSession {
  id: string;
  revision: number;
  /** Path on the VOID web app where the session opens. */
  path: string;
}

interface Workspace {
  id: string;
  name: string;
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function unsupported(error: unknown): never {
  if (error instanceof CoreError && (error.status === 404 || error.status === 405)) {
    throw new CliError(
      "This VOID deployment does not support live dev sessions yet.",
      "Use `void dev` for the local preview, or point --api at a VOID that has dev sessions enabled.",
    );
  }
  throw error;
}

export async function pickWorkspace(client: CoreClient, requested?: string): Promise<Workspace> {
  const workspaces = await client.json<Workspace[]>("/workspaces", "GET");
  if (requested) {
    const match = workspaces.find((w) => w.id === requested || w.name.toLowerCase() === requested.toLowerCase());
    if (match) return match;
    if (UUID.test(requested)) throw new CliError("That workspace is not available to your account.");
    throw new CliError(`No workspace named "${requested}".`, `Your workspaces: ${workspaces.map((w) => w.name).join(", ") || "none"}.`);
  }
  if (workspaces.length === 1) return workspaces[0]!;
  if (workspaces.length === 0) throw new CliError("Your account has no workspace.", "Create one in VOID first.");
  throw new CliError("Choose a workspace with --workspace.", `Your workspaces: ${workspaces.map((w) => `${w.name} (${w.id})`).join(", ")}.`);
}

/**
 * A live dev session installs your unreviewed app into one workspace, visible only to you, and updates it on
 * every save. It uses the same consent screen and scope checks as a published app.
 */
export class LiveSession {
  private session: DevSession | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private client: CoreClient, readonly workspace: Workspace) {}

  get url(): string | null {
    return this.session ? `${this.client.webUrl}${this.session.path}` : null;
  }

  async start(project: Project, bundle: Bundle): Promise<void> {
    try {
      this.session = await this.client.json<DevSession>("/dev-sessions", "POST", {
        workspace_id: this.workspace.id,
        manifest: JSON.parse(project.manifestText),
      });
      await this.upload(project, bundle);
    } catch (error) {
      unsupported(error);
    }
  }

  /** Uploads a new bundle. Calls are serialized so a slow upload never overtakes a newer one. */
  push(project: Project, bundle: Bundle): Promise<number> {
    const run = this.queue.then(() => this.upload(project, bundle));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async upload(project: Project, bundle: Bundle): Promise<number> {
    if (!this.session) throw new CliError("The live session has not started.");
    const overrides: Record<string, Uint8Array> = { "app/main.js": bundle.js };
    if (bundle.tools) overrides["app/tools.js"] = bundle.tools;
    if (bundle.css) overrides["app/main.css"] = bundle.css;
    const packed = await packProject(project, overrides);
    const result = await this.client.request<{ revision: number }>(`/dev-sessions/${this.session.id}/bundle`, {
      method: "PUT",
      headers: { "Content-Type": "application/zip", "X-Artifact-SHA256": packed.sha256 },
      body: Buffer.from(packed.artifact),
    });
    this.session = { ...this.session, revision: result.revision };
    return result.revision;
  }

  async stop(): Promise<void> {
    if (!this.session) return;
    const id = this.session.id;
    this.session = null;
    await this.client.request(`/dev-sessions/${id}`, { method: "DELETE" }).catch(() => undefined);
  }
}
