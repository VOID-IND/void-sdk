import { execFileSync } from "node:child_process";
import { CoreClient, CoreError } from "./core.js";
import { CliError } from "./log.js";
import { packProject } from "./pack.js";
import { pickWorkspace } from "./live.js";
import type { Project } from "./project.js";

interface Publisher { id: string; slug: string }
interface Link { id: string; app_key: string; repository: string }
interface Build { id: string; status: string; commit_sha: string; repository: string }

const SHA = /^[0-9a-f]{40}$/;

function git(root: string, ...args: string[]): string {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    throw new CliError("This command needs a git repository.", "Run `git init`, commit, and push to GitHub first.");
  }
}

export function resolveCommit(root: string, requested?: string): string {
  if (requested) {
    if (!SHA.test(requested)) throw new CliError("--commit must be a full 40-character lowercase SHA.");
    return requested;
  }
  if (git(root, "status", "--porcelain")) throw new CliError("You have uncommitted changes.", "Commit them (including app/) and push before submitting.");
  const sha = git(root, "rev-parse", "HEAD");
  if (!git(root, "branch", "-r", "--contains", sha)) {
    throw new CliError("This commit has not been pushed.", "Push to GitHub. Reviewers pin the exact commit from there.");
  }
  return sha;
}

export interface SubmitOptions {
  workspace?: string;
  commit?: string;
  /** Upload the packed archive instead of asking VOID to build the commit. */
  upload?: boolean;
}

export async function submit(client: CoreClient, project: Project, options: SubmitOptions): Promise<{ summary: string }> {
  const workspace = await pickWorkspace(client, options.workspace);
  const commit = resolveCommit(project.root, options.commit);
  const manifest = project.manifest;

  const publishers = await client.json<Publisher[]>("/app-registry/publishers?limit=100", "GET");
  const publisher = publishers.find((p) => p.slug === manifest.publisher);
  if (!publisher) {
    throw new CliError(`You have no publisher named "${manifest.publisher}".`, "Create it under Developer in VOID, or change publisher and namespace in the manifest.");
  }
  const links = await client.json<Link[]>(`/developer-portal/publishers/${publisher.id}/repositories`, "GET");
  const link = links.find((l) => l.app_key === manifest.id);
  if (!link) {
    throw new CliError(`${manifest.id} has no linked GitHub repository.`, "Link it under Developer → GitHub repositories, then retry.");
  }

  try {
    if (options.upload) {
      const packed = await packProject(project);
      await client.request(`/developer-portal/publishers/${publisher.id}/repositories/${link.id}/submissions?workspace_id=${workspace.id}&commit_sha=${commit}`, {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body: Buffer.from(packed.artifact),
      });
      return { summary: `Uploaded ${packed.fileName} (sha256 ${packed.sha256.slice(0, 12)}…) from ${link.repository}@${commit.slice(0, 7)} for review.` };
    }
    const build = await client.json<Build>(`/developer-portal/publishers/${publisher.id}/repositories/${link.id}/builds`, "POST", {
      workspace_id: workspace.id,
      commit_sha: commit,
    });
    return { summary: `Build ${build.status} for ${build.repository}@${build.commit_sha.slice(0, 7)}. Follow it under Developer → Builds.` };
  } catch (error) {
    if (error instanceof CoreError && error.status === 403) throw new CliError("Your account is not enabled for publishing.", "Turn on developer access under Settings in VOID.");
    throw error;
  }
}
