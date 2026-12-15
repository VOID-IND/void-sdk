import { createInterface } from "node:readline/promises";
import { CliError } from "./log.js";

export function canPrompt(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

export async function ask(question: string, fallback?: string): Promise<string> {
  if (!canPrompt()) throw new CliError(`Cannot ask "${question}" without a terminal.`, "Pass the value as a flag.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(fallback ? `${question} (${fallback}) ` : `${question} `)).trim();
    return answer || fallback || "";
  } finally {
    rl.close();
  }
}

/** Reads a secret without echoing it. */
export async function askHidden(question: string): Promise<string> {
  if (!canPrompt()) throw new CliError(`Cannot ask "${question}" without a terminal.`, "Set VOID_ACCESS_TOKEN instead.");
  process.stdout.write(`${question} `);
  const stdin = process.stdin;
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") {
          cleanup();
          process.stdout.write("\n");
          return resolve(value);
        }
        if (char === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          return reject(new CliError("Cancelled."));
        }
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else value += char;
      }
    };
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
    };
    stdin.on("data", onData);
  });
}
