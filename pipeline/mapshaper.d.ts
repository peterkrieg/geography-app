declare module "mapshaper" {
  const mapshaper: { applyCommands(cmd: string, input: Record<string, unknown>): Promise<Record<string, { toString(): string }>> };
  export default mapshaper;
}
