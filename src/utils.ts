export function getConfigPathFromArgv(argv: string[] = process.argv): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--mcp-config") {
      return argv[index + 1];
    }
    if (value.startsWith("--mcp-config=")) {
      return value.slice("--mcp-config=".length);
    }
  }
  return undefined;
}
