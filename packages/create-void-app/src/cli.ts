#!/usr/bin/env node
import { basename, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { TEMPLATES, checkSlug, scaffold, toSlug, type TemplateId } from "./index.js";

interface Args {
  directory?: string;
  template?: string;
  namespace?: string;
  yes: boolean;
  help: boolean;
}

function parse(argv: string[]): Args {
  const args: Args = { yes: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "-y" || arg === "--yes") args.yes = true;
    else if (arg === "-h" || arg === "--help") args.help = true;
    else if (arg === "-t" || arg === "--template") args.template = argv[++i];
    else if (arg === "-n" || arg === "--namespace") args.namespace = argv[++i];
    else if (!arg.startsWith("-") && !args.directory) args.directory = arg;
    else throw new Error(`Unknown option ${arg}. Use --help.`);
  }
  return args;
}

const HELP = `create-void-app [directory] [options]

Options
  -t, --template <id>     ${TEMPLATES.map((t) => t.id).join(" | ")}
  -n, --namespace <slug>  Publisher namespace (your company or GitHub name)
  -y, --yes               Accept defaults, never prompt
  -h, --help              Show this message
`;

async function main() {
  const args = parse(process.argv.slice(2));
  if (args.help) return void console.log(HELP);
  const interactive = !args.yes && process.stdin.isTTY;
  const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  const ask = async (question: string, fallback: string) => {
    if (!rl) return fallback;
    const answer = (await rl.question(`${question} (${fallback}) `)).trim();
    return answer || fallback;
  };

  try {
    const directory = args.directory ?? (await ask("Project folder", "my-void-app"));
    const defaultName = toSlug(basename(resolve(directory))) || "my-app";
    const name = toSlug(await ask("App name", defaultName)) || defaultName;
    const namespace = args.namespace ?? (await ask("Publisher namespace", toSlug(process.env.USER ?? "") || "acme"));
    let template = args.template as TemplateId | undefined;
    if (!template) {
      template = "react";
      if (rl) {
        console.log(TEMPLATES.map((t, i) => `  ${i + 1}. ${t.label}  ${t.hint}`).join("\n"));
        const pick = Number(await ask("Template number", "1"));
        template = TEMPLATES[pick - 1]?.id ?? "react";
      }
    }
    for (const [value, label] of [[name, "App name"], [namespace, "Namespace"]] as const) {
      const problem = checkSlug(value, label);
      if (problem) throw new Error(problem);
    }
    const result = await scaffold({ directory, template, namespace, name });
    const cd = relative(process.cwd(), result.directory) || ".";
    console.log(`\nCreated ${result.appId} in ${cd}\n\nNext steps:\n  cd ${cd}\n  npm install\n  npm run dev\n\nDocs: https://github.com/VOID-IND/void-sdk#readme`);
  } finally {
    rl?.close();
  }
}

main().catch((error: Error) => {
  console.error(`✗ ${error.message}`);
  process.exit(1);
});
