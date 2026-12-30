/** PROBE: the real server, which also says the NAMES of the cookies at the sign-up's two addresses. */
const serve = Bun.serve;
Bun.serve = ((options: any) =>
  serve({
    ...options,
    fetch(request: Request, server: unknown) {
      const path = new URL(request.url).pathname;
      if (path === "/api/callback" || path === "/api/register") {
        const names = (request.headers.get("cookie") ?? "")
          .split(/;\s*/)
          .map((c) => c.split("=")[0]);
        console.log(
          `[auth] ${path} comes with: ${names.join(",") || "nothing"}`,
        );
      }
      return options.fetch(request, server);
    },
  })) as typeof serve;
await import("../server/index");
export {};
