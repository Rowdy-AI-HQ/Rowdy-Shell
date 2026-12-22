import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const files = {};
files["package.json"] = JSON.stringify({name:"rowdy-shell",version:"0.1.0",private:true,type:"module",description:"Linux shell only: xterm.js, WebSocket, node-pty bash/zsh, Docker sandbox per workspace",scripts:{start:"node src/server.js",test:"node --test test/"},dependencies:{ws:"^8.18.0","node-pty":"^1.0.0"},engines:{node:">=20"}},null,2)+"\n";
files[".gitignore"] = "node_modules/\n.env\nworkspace/\n";
files["src/auth.js"] = `import { timingSafeEqual } from "node:crypto";
export function tokenOk(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(String(given)), b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}
`;
files["src/pty.js"] = `import * as pty from "node-pty";
export function spawnShell({ shell, workspace, cols = 100, rows = 30 }) {
  const chosen = shell || process.env.ROWDY_SHELL || (process.platform === "win32" ? "powershell.exe" : "bash");
  const args = chosen.includes("zsh") || chosen.includes("bash") ? ["-l"] : [];
  return pty.spawn(chosen, args, { name: "xterm-256color", cols, rows, cwd: workspace,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, USER: process.env.USER,
      LANG: process.env.LANG || "C.UTF-8", TERM: "xterm-256color", ROWDY_WORKSPACE: workspace } });
}
`;
files["src/server.js"] = `import http from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, join, extname } from "node:path";
import { WebSocketServer } from "ws";
import { tokenOk } from "./auth.js";
import { spawnShell } from "./pty.js";
// Linux shell only. Refuses to start without a token: never a public
// unauthenticated shell. Workers cannot run this; APIv3/APIv2 only route to it.
export function createShellServer(options = {}) {
  const token = options.token ?? process.env.ROWDYX_TOKEN ?? process.env.ROWDY_SHELL_TOKEN;
  if (!token) throw new Error("ROWDYX_TOKEN is required: refusing unauthenticated shell");
  const workspace = resolve(options.workspace || process.env.ROWDYX_WORKSPACE || process.cwd());
  const publicDir = resolve(options.publicDir || join(process.cwd(), "public"));
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/health") { res.setHeader("content-type","application/json");
      return res.end(JSON.stringify({ ok:true, service:"Rowdy-Shell", runtime:"htch-runtime", auth:"token", shell: options.shell || process.env.ROWDY_SHELL || "bash", workspace })); }
    const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (!/^[a-z0-9._-]+$/i.test(name)) { res.statusCode = 404; return res.end("not found"); }
    try { const body = await readFile(join(publicDir, name));
      res.setHeader("content-type", extname(name) === ".js" ? "text/javascript" : "text/html; charset=utf-8");
      res.end(body);
    } catch { res.statusCode = 404; res.end("not found"); }
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "http://localhost");
    const given = url.searchParams.get("token") || req.headers["x-rowdyx-token"];
    if (url.pathname !== "/shell" || !tokenOk(given, token)) {
      socket.write("HTTP/1.1 401 Unauthorized\\r\\n\\r\\n"); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });
  wss.on("connection", (ws) => {
    const term = spawnShell({ shell: options.shell, workspace });
    const send = (data) => { if (ws.readyState === 1) ws.send(JSON.stringify({ type:"output", data })); };
    term.onData(send);
    term.onExit(({ exitCode }) => { send("\\r\\n[shell exited " + exitCode + "]\\r\\n"); try { ws.close(); } catch {} });
    ws.on("message", (raw) => { try { const m = JSON.parse(String(raw));
      if (m.type === "input" && typeof m.data === "string") term.write(m.data);
      else if (m.type === "resize") term.resize(Math.max(20,Math.min(400,m.cols|0||100)), Math.max(5,Math.min(200,m.rows|0||30)));
    } catch { term.write(String(raw)); } });
    const ping = setInterval(() => { try { ws.ping(); } catch {} }, 30000);
    ws.on("close", () => { clearInterval(ping); try { term.kill(); } catch {} });
  });
  return { server, wss, workspace,
    listen(port = 8787, host = "127.0.0.1") { return new Promise((d) => server.listen(port, host, () => d(server.address()))); },
    close() { return new Promise((d) => { wss.close(); server.close(() => d()); }); } };
}
if (import.meta.url === "file://" + process.argv[1]) {
  const app = createShellServer();
  const port = Number(process.env.PORT || 8787);
  await app.listen(port, process.env.HOST || "127.0.0.1");
  console.log("Rowdy-Shell listening on http://127.0.0.1:" + port + " workspace=" + app.workspace);
}
`;
files["public/index.html"] = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Rowdy-Shell</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css">
<style>body{margin:0;background:#000;color:#f5f5f5;font-family:system-ui}main{max-width:980px;margin:auto;padding:16px}
.bar{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.bar input{flex:1;min-width:170px;background:#111;border:1px solid #333;color:#fff;border-radius:12px;padding:11px;font-size:16px}
button{background:#f5f5f5;border:0;border-radius:999px;padding:11px 16px;cursor:pointer}
#term{height:min(70vh,640px);background:#050505;border:1px solid #262626;border-radius:16px;padding:10px}</style></head>
<body><main><h1>🖥 Rowdy-Shell</h1><p>Linux shell only — your server, your token. Never public unauthenticated.</p>
<div class="bar"><input id="server" placeholder="https://shell.example.com or gateway URL"><input id="token" type="password" placeholder="Token"><button id="connect">Connect</button></div>
<div id="term"></div></main>
<script src="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js"><\/script>
<script src="https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js"><\/script>
<script src="app.js"><\/script></body></html>
`;
files["public/app.js"] = `const term = new Terminal({ cursorBlink:true, fontSize:14, theme:{ background:"#050505", cursor:"#7ee787" } });
const fit = new FitAddon.FitAddon(); term.loadAddon(fit); term.open(document.getElementById("term")); fit.fit();
term.writeln("Rowdy-Shell: enter server + token, Connect, then pwd / vim / htop. Ctrl+C works.");
let ws;
term.onData((d) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type:"input", data:d })); });
term.onResize(({cols,rows}) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type:"resize", cols, rows })); });
window.addEventListener("resize", () => fit.fit());
document.getElementById("connect").onclick = () => {
  const base = document.getElementById("server").value.trim().replace(/\/$/, "") || location.origin;
  const token = document.getElementById("token").value;
  ws = new WebSocket(base.replace(/^http/, "ws") + "/shell?token=" + encodeURIComponent(token));
  ws.onopen = () => { term.writeln("[connected]"); ws.send(JSON.stringify({ type:"resize", cols:term.cols, rows:term.rows })); term.focus(); };
  ws.onmessage = (e) => { try { term.write(JSON.parse(e.data).data || ""); } catch { term.write(e.data); } };
  ws.onclose = () => term.writeln("[disconnected — Connect to reconnect]");
};
`;
files["test/shell.test.js"] = `import test from "node:test";
import assert from "node:assert/strict";
import { tokenOk } from "../src/auth.js";
import { createShellServer } from "../src/server.js";
import WebSocket from "ws";
test("token auth exact + refuses unauthenticated", () => {
  assert.equal(tokenOk("s","s"), true); assert.equal(tokenOk("x","s"), false);
  assert.throws(() => createShellServer({ token:"" }), /ROWDYX_TOKEN/);
});
test("local pty pwd/echo/resize/Ctrl+C", async () => {
  const app = createShellServer({ token:"test-token", workspace: process.cwd() });
  const addr = await app.listen(0, "127.0.0.1");
  const out = await new Promise((resolve, reject) => {
    const ws = new WebSocket("ws://127.0.0.1:" + addr.port + "/shell?token=test-token");
    let buf = ""; const timer = setTimeout(() => reject(new Error(buf)), 9000);
    ws.on("open", () => { ws.send(JSON.stringify({type:"resize",cols:120,rows:40}));
      ws.send(JSON.stringify({type:"input",data:"pwd; echo rowdy-shell-ok; sleep 5\\r"}));
      setTimeout(() => ws.send(JSON.stringify({type:"input",data:"\\u0003"})), 1200);
      setTimeout(() => ws.send(JSON.stringify({type:"input",data:"echo after-ctrlc\\r"})), 2200); });
    ws.on("message", (m) => { buf += JSON.parse(String(m)).data || "";
      if (buf.includes("after-ctrlc")) { clearTimeout(timer); ws.close(); resolve(buf); } });
    ws.on("error", reject);
  });
  assert.match(out, /rowdy-shell-ok/); assert.match(out, /after-ctrlc/);
  await app.close();
});
test("wrong token rejected", async () => {
  const app = createShellServer({ token:"test-token" });
  const addr = await app.listen(0, "127.0.0.1");
  const msg = await new Promise((resolve) => {
    const ws = new WebSocket("ws://127.0.0.1:" + addr.port + "/shell?token=wrong");
    ws.on("error", (e) => resolve(String(e.message))); ws.on("open", () => resolve("open"));
  });
  assert.match(msg, /401|Unexpected/); await app.close();
});
`;
files["Dockerfile"] = `FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends bash zsh git curl vim-tiny htop procps python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/* && useradd -m -s /bin/bash rowdyx \
  && mkdir -p /workspace && chown rowdyx:rowdyx /workspace
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY public ./public
USER rowdyx
ENV ROWDYX_WORKSPACE=/workspace HOST=0.0.0.0 PORT=8787 TERM=xterm-256color
EXPOSE 8787
CMD ["node", "src/server.js"]
`;
files["docker-compose.yml"] = `# One isolated sandbox per workspace. ROWDYX_TOKEN=secret docker compose up --build
services:
  shell:
    build: .
    container_name: rowdy-shell-\${ROWDYX_WORKSPACE_NAME:-default}
    restart: unless-stopped
    environment:
      ROWDYX_TOKEN: \${ROWDYX_TOKEN:?set ROWDYX_TOKEN}
      ROWDY_SHELL: \${ROWDY_SHELL:-bash}
    ports: ["127.0.0.1:8787:8787"]
    volumes: ["workspace:/workspace"]
    cpus: "1.0"
    mem_limit: 512m
    memswap_limit: 512m
    pids_limit: 256
    read_only: true
    tmpfs: ["/tmp:size=64m,mode=1777", "/home/rowdyx:size=64m,mode=0755"]
    cap_drop: ["ALL"]
    security_opt: ["no-new-privileges:true", "seccomp=./sandbox/seccomp.json"]
    ulimits: { nofile: { soft: 1024, hard: 2048 }, nproc: 256 }
volumes: { workspace: {} }
`;
files["sandbox/seccomp.json"] = JSON.stringify({defaultAction:"SCMP_ACT_ERRNO",architectures:["SCMP_ARCH_X86_64","SCMP_ARCH_AARCH64"],syscalls:[{names:["read","write","openat","close","fstat","newfstatat","lseek","mmap","mprotect","munmap","brk","ioctl","access","faccessat","pipe","pipe2","select","pselect6","poll","ppoll","dup","dup2","dup3","clone","fork","vfork","execve","exit","exit_group","wait4","kill","rt_sigaction","rt_sigprocmask","sigaltstack","getpid","getuid","getgid","geteuid","getegid","getcwd","chdir","mkdir","rmdir","unlink","unlinkat","rename","renameat","stat","lstat","getdents64","readlink","readlinkat","chmod","fchmod","chown","fchown","umask","gettimeofday","clock_gettime","nanosleep","socket","connect","accept","accept4","bind","listen","sendto","recvfrom","setsockopt","getsockopt","shutdown","epoll_create1","epoll_ctl","epoll_wait","eventfd2","timerfd_create","futex","set_tid_address","set_robust_list","prlimit64","getrandom","rseq","madvise","arch_prctl","tgkill","sched_yield","gettid","fcntl","flock","fsync","fdatasync","truncate","ftruncate","getdents","inotify_init1","inotify_add_watch"],action:"SCMP_ACT_ALLOW"}]},null,2)+"\n";
files["nix/flake.nix"] = `{
  description = "Rowdy-Shell dev shell";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-24.11";
  outputs = { self, nixpkgs }: let
    system = "x86_64-linux"; pkgs = nixpkgs.legacyPackages.\${system};
  in { devShells.\${system}.default = pkgs.mkShell {
    packages = [ pkgs.nodejs_20 pkgs.bash pkgs.zsh pkgs.git pkgs.vim pkgs.htop pkgs.python3 pkgs.gnumake pkgs.gcc ];
  }; };
}
`;
files["nix/shell.nix"] = `{ pkgs ? import <nixpkgs> {} }:
pkgs.mkShell { packages = [ pkgs.nodejs_20 pkgs.bash pkgs.zsh pkgs.git pkgs.vim pkgs.htop ]; }
`;
files["docs/API-GATEWAY.md"] = `# APIv3 gateway / APIv2 route

Workers cannot run Linux or node-pty. The real shell runs here (Rowdy-Shell)
on a Linux server or Docker sandbox; Cloudflare only routes to it:

Browser xterm.js -> APIv3 /shell -> APIv2 /shell -> Rowdy-Shell WS -> node-pty bash/zsh

APIv2 secrets: ROWDYX_SHELL_URL=https://shell.example.com (your Cloudflare
Tunnel), ROWDYX_TOKEN=same token as this server. Website connects via the
gateway URL https://apiv3.areturns13.workers.dev with the token.
Health: GET /shell/health on APIv3, APIv2 and this server.
Never expose a public unauthenticated shell.
`;
files["README.md"] = `# Rowdy-Shell

Linux shell only — Replit-style architecture:

- xterm.js UI (public/) with stdin/stdout/resize over WebSocket
- node-pty bash/zsh (src/pty.js, src/server.js), token auth, reconnect
- Docker sandbox per workspace: Dockerfile + docker-compose.yml with
  seccomp profile (sandbox/seccomp.json), CPU/memory/pids caps, read-only
  root, cap-drop ALL, no-new-privileges
- Nix config: nix/flake.nix, nix/shell.nix
- APIv3 gateway / APIv2 route docs: docs/API-GATEWAY.md

## Run local

\`\`\`bash
npm install
ROWDYX_TOKEN=choose-a-long-secret npm start
# open http://127.0.0.1:8787, enter token, Connect, type pwd / vim / htop
\`\`\`

## Docker sandbox

\`\`\`bash
ROWDYX_TOKEN=choose-a-long-secret docker compose up --build
\`\`\`

Expose only through your own Cloudflare Tunnel. The server refuses to start
without ROWDYX_TOKEN — never a public unauthenticated shell.

## Test

\`\`\`bash
npm test
\`\`\`

MIT License. By Jayden Imel / Rowdy-AI-HQ.
`;
for (const [path, body] of Object.entries(files)) {
  mkdirSync(dirname(path) || ".", { recursive: true });
  writeFileSync(path, body);
  console.log("wrote", path);
}
