export interface PerfArgs {
  scenarios: string[] | null;
  updateBaseline: boolean;
  url: string | null;
  noBuild: boolean;
  strict: boolean;
  requireBaseline: boolean;
  json: boolean;
  help: boolean;
}

export class PerfUsageError extends Error {}

export const USAGE_TEXT = `ESIray performance regression runner

Usage:
  pnpm perf [options]
  pnpm perf:update-baseline

Options:
  --scenario=<keys>        Comma-separated scenario keys to run (e.g. A,B) or "all"
  --update-baseline         Write the measured summaries as the new baseline
  --url=<url>               Measure against an already-running server (skips build and server management)
  --no-build                Reuse the existing dist/ build in managed mode
  --strict                  Treat warnings as failures (exit 1)
  --require-baseline        Exit 2 when a selected scenario has no baseline
  --json                    Print the machine-readable run summary to stdout
  --help                    Show this help

Exit codes:
  0  pass (warnings allowed unless --strict)
  1  performance regression detected
  2  configuration or infrastructure error
`;

const VALUE_FLAGS = new Set(["--scenario", "--url"]);
const BOOLEAN_FLAGS = new Set([
  "--update-baseline",
  "--no-build",
  "--strict",
  "--require-baseline",
  "--json",
  "--help",
]);

export function parsePerfArgs(argv: string[]): PerfArgs {
  const args: PerfArgs = {
    scenarios: null,
    updateBaseline: false,
    url: null,
    noBuild: false,
    strict: false,
    requireBaseline: false,
    json: false,
    help: false,
  };
  for (const arg of argv) {
    const equalsIndex = arg.indexOf("=");
    const name = equalsIndex === -1 ? arg : arg.slice(0, equalsIndex);
    if (BOOLEAN_FLAGS.has(name)) {
      if (equalsIndex !== -1) {
        throw new PerfUsageError(`Flag ${name} does not accept a value`);
      }
      switch (name) {
        case "--update-baseline":
          args.updateBaseline = true;
          break;
        case "--no-build":
          args.noBuild = true;
          break;
        case "--strict":
          args.strict = true;
          break;
        case "--require-baseline":
          args.requireBaseline = true;
          break;
        case "--json":
          args.json = true;
          break;
        case "--help":
          args.help = true;
          break;
      }
      continue;
    }
    if (VALUE_FLAGS.has(name)) {
      const value = equalsIndex === -1 ? null : arg.slice(equalsIndex + 1);
      if (value === null || value.length === 0) {
        throw new PerfUsageError(`Flag ${name} requires a value (use ${name}=<value>)`);
      }
      if (name === "--scenario") {
        const keys = value
          .split(",")
          .map((key) => key.trim())
          .filter((key) => key.length > 0);
        if (keys.length === 0) {
          throw new PerfUsageError("--scenario requires at least one scenario key");
        }
        args.scenarios = keys;
      } else if (name === "--url") {
        args.url = value;
      }
      continue;
    }
    throw new PerfUsageError(`Unknown option "${arg}" (see --help)`);
  }
  return args;
}
