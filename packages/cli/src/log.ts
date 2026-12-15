const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const wrap = (open: number, close: number) => (s: string) => (tty ? `\u001b[${open}m${s}\u001b[${close}m` : s);

export const c = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  red: wrap(31, 39),
  green: wrap(32, 39),
  yellow: wrap(33, 39),
  cyan: wrap(36, 39),
};

export const log = {
  info: (message: string) => console.log(message),
  ok: (message: string) => console.log(`${c.green("✓")} ${message}`),
  warn: (message: string) => console.warn(`${c.yellow("!")} ${message}`),
  error: (message: string) => console.error(`${c.red("✗")} ${message}`),
  step: (message: string) => console.log(`${c.cyan("›")} ${message}`),
};

/** An error whose message is meant for the person at the terminal. No stack trace is printed. */
export class CliError extends Error {
  constructor(message: string, readonly hint?: string) {
    super(message);
    this.name = "CliError";
  }
}
