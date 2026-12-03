// 「画像はどこにも送信しない」の確認: Edge（ヘッドレス）で画像を読み取らせ、その間の通信先をすべて記録する。
// 使い方: サイトを 127.0.0.1:8765 で配信してから node scripts/check_network.mjs
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = "http://127.0.0.1:8765/";
const edge = process.env.EDGE ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9334;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proc = spawn(edge, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "p05net-"))}`, "about:blank"], { stdio: "ignore" });

let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try { wsUrl = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page")?.webSocketDebuggerUrl; } catch {}
  await sleep(200);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0; const waiting = new Map(); const urls = new Map(); // url -> Set(発信元)
const targets = [];
const send = (method, params = {}, sessionId) => new Promise((r) => {
  const id = ++seq; waiting.set(id, r);
  ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
});
const sessionType = new Map(); // sessionId -> "worker" など
ws.onmessage = async (e) => {
  const m = JSON.parse(e.data);
  if (m.method === "Network.requestWillBeSent") {
    const u = m.params.request.url.split("?")[0];
    const who = m.sessionId ? sessionType.get(m.sessionId) ?? "child" : "page";
    if (!urls.has(u)) urls.set(u, new Set());
    urls.get(u).add(who);
  }
  if (m.method === "Target.attachedToTarget") {
    // ワーカーなど子ターゲット: 実行開始前に止まっているので、通信の記録を有効にしてから再開する
    const { sessionId, targetInfo } = m.params;
    sessionType.set(sessionId, targetInfo.type);
    targets.push(`${targetInfo.type} ${targetInfo.url.slice(0, 80)}`);
    await send("Network.enable", {}, sessionId).catch(() => {});
    await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId).catch(() => {});
    await send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
  }
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
};
await send("Network.enable");
await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
await send("Page.navigate", { url: `${base}?image=samples/mixed_photo.jpg&debug=1` });
for (let i = 0; i < 120; i++) {
  await sleep(500);
  const v = (await send("Runtime.evaluate", { expression: "!!document.getElementById('debug')", returnByValue: true })).result?.result?.value;
  if (v) break;
}
await sleep(1000);
const all = [...urls.keys()];
const external = all.filter((u) => !u.startsWith(base) && !u.startsWith("blob:") && !u.startsWith("data:"));
console.log("attached targets:", targets.length ? "" : "なし");
for (const t of targets) console.log("  " + t);
console.log("requests:", all.length);
for (const u of all.sort()) console.log(`  [${[...urls.get(u)].join(",")}] ${u}`);
const fromWorker = all.filter((u) => [...urls.get(u)].some((w) => w !== "page"));
console.log("ワーカー等からの通信:", fromWorker.length, "件");
console.log(external.length ? "EXTERNAL: " + external.join(", ") : "外部への通信: なし（すべて " + base + " 内）");
ws.close(); proc.kill();
