import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { CliError } from "./log.js";

export const DEFAULT_API_URL = "https://void-omega-nine.vercel.app/api/v1";
export const DEFAULT_WEB_URL = "https://void-eua6-ten.vercel.app";

export interface Credentials {
  apiUrl: string;
  webUrl: string;
  accessToken: string;
  refreshToken?: string;
  email?: string;
}

function configDir(): string {
  return process.env.VOID_CONFIG_DIR ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "void");
}
const credentialsPath = () => join(configDir(), "credentials.json");

function normalizeApi(url: string): string {
  const parsed = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) {
    throw new CliError("The VOID API URL must use HTTPS (http is allowed only for localhost).");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new CliError("The API URL must not contain credentials, a query or a fragment.");
  return parsed.href.replace(/\/$/, "");
}

export async function saveCredentials(credentials: Credentials): Promise<void> {
  const file = credentialsPath();
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify(credentials, null, 2), { mode: 0o600 });
  await chmod(file, 0o600);
}

export async function clearCredentials(): Promise<boolean> {
  try {
    await rm(credentialsPath());
    return true;
  } catch {
    return false;
  }
}

/** Environment variables win over the saved login, which suits CI. */
export async function loadCredentials(): Promise<Credentials | null> {
  const envToken = process.env.VOID_ACCESS_TOKEN;
  const apiUrl = process.env.VOID_API_URL;
  if (envToken) {
    return { apiUrl: normalizeApi(apiUrl ?? DEFAULT_API_URL), webUrl: process.env.VOID_WEB_URL ?? DEFAULT_WEB_URL, accessToken: envToken };
  }
  try {
    const saved = JSON.parse(await readFile(credentialsPath(), "utf8")) as Credentials;
    return { ...saved, apiUrl: normalizeApi(apiUrl ?? saved.apiUrl) };
  } catch {
    return null;
  }
}

export async function requireCredentials(): Promise<Credentials> {
  const credentials = await loadCredentials();
  if (!credentials) throw new CliError("You are not signed in.", "Run `void login`, or set VOID_ACCESS_TOKEN.");
  return credentials;
}

export class CoreError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "CoreError";
  }
}

interface Envelope<T> {
  success?: boolean;
  data?: T;
  error?: { message?: string };
  detail?: unknown;
}

export class CoreClient {
  constructor(private credentials: Credentials, private fetcher: typeof fetch = fetch) {}

  get webUrl() { return this.credentials.webUrl; }

  private async send(path: string, init: RequestInit, retry: boolean): Promise<Response> {
    if (!path.startsWith("/") || path.startsWith("//")) throw new TypeError("Expected an API path.");
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.credentials.accessToken}`);
    headers.set("Accept", "application/json");
    const response = await this.fetcher(`${this.credentials.apiUrl}${path}`, { ...init, headers, redirect: "error" });
    if (response.status === 401 && retry && this.credentials.refreshToken && (await this.refresh())) return this.send(path, init, false);
    return response;
  }

  private async refresh(): Promise<boolean> {
    const response = await this.fetcher(`${this.credentials.apiUrl}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: this.credentials.refreshToken }),
    });
    const body = (await response.json().catch(() => null)) as Envelope<{ access_token: string }> | null;
    if (!response.ok || !body?.success || !body.data?.access_token) return false;
    this.credentials = { ...this.credentials, accessToken: body.data.access_token };
    if (!process.env.VOID_ACCESS_TOKEN) await saveCredentials(this.credentials);
    return true;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.send(path, init, true);
    if (response.status === 204) return undefined as T;
    const body = (await response.json().catch(() => null)) as Envelope<T> | null;
    if (!response.ok || body?.success === false) {
      const detail = body?.error?.message ?? (typeof body?.detail === "string" ? body.detail : undefined);
      throw new CoreError(response.status, detail ?? `VOID answered ${response.status}.`);
    }
    return body?.data as T;
  }

  json<T>(path: string, method: string, data?: unknown): Promise<T> {
    return this.request<T>(path, {
      method,
      ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
    });
  }
}

export interface LoginResult {
  credentials: Credentials;
}

/** Signs in with email and password and returns credentials. Nothing is saved here. */
export async function passwordLogin(apiUrl: string, webUrl: string, email: string, password: string, fetcher: typeof fetch = fetch): Promise<Credentials> {
  const base = normalizeApi(apiUrl);
  const response = await fetcher(`${base}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = (await response.json().catch(() => null)) as Envelope<{ access_token: string; refresh_token: string }> | null;
  if (!response.ok || !body?.success || !body.data) {
    throw new CliError(response.status === 401 || response.status === 400 ? "Email or password is incorrect." : `Sign-in failed (${response.status}).`,
      "Accounts created with Google sign-in can use a token: set VOID_ACCESS_TOKEN.");
  }
  return { apiUrl: base, webUrl, accessToken: body.data.access_token, refreshToken: body.data.refresh_token, email };
}
