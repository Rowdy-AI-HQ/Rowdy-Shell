import { Container, getContainer } from "@cloudflare/containers";

// Rowdy-Shell on Cloudflare Containers: real Linux container running
// node-pty bash/zsh (Dockerfile). This Worker only authenticates and routes
// the WebSocket to the container. Token is a server-side secret:
//   npx wrangler secret put ROWDYX_TOKEN
// Never a public unauthenticated shell.
export class RowdyShellContainer extends Container {
  defaultPort = 8787;
  sleepAfter = "10m";
  envVars = {
    ROWDYX_WORKSPACE: "/workspace",
    HOST: "0.0.0.0",
    PORT: "8787",
  };
  override async fetch(request) {
    return super.fetch(request);
  }
}
function tokenOk(given, expected) {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" || url.pathname === "/shell/health") {
      return Response.json({ ok: true, service: "Rowdy-Shell", runtime: "htch-runtime",
        platform: "Cloudflare Containers", auth: "token", configured: !!env.ROWDYX_TOKEN });
    }
    if (!env.ROWDYX_TOKEN) return Response.json({ ok: false, error: "shell_not_configured",
      note: "Set ROWDYX_TOKEN secret. No public unauthenticated shell." }, { status: 503 });
    const given = url.searchParams.get("token") || request.headers.get("x-rowdyx-token");
    if (!tokenOk(given, env.ROWDYX_TOKEN))
      return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
    const workspace = url.searchParams.get("workspace") || "default";
    const container = getContainer(env.ROWDY_SHELL, workspace);
    await container.startAndWaitForPorts({ ports: [8787],
      startOptions: { envVars: { ROWDYX_TOKEN: env.ROWDYX_TOKEN } } });
    return container.fetch(request);
  },
};
