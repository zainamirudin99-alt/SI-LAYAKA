declare module "@/server/legacy-api/*" {
  const handler: (
    req: Record<string, unknown>,
    res: Record<string, unknown>
  ) => Promise<unknown> | unknown;
  export default handler;
}
