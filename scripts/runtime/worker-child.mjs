import { openSync, mkdirSync, readFileSync, unlinkSync, closeSync, writeSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { applyRuntimeEnvironment, projectRoot } from "./environment.mjs";
import { watchParent } from "./parent-lifecycle.mjs";
import { parseLockOwner, decideLockAction } from "./worker-lock-lib.mjs";

const registry = createRequire(import.meta.url)("../../src/lib/runtime/worker-registry.json");
applyRuntimeEnvironment();
const item = registry.find(worker => worker.id === process.argv[2]);
if (!item) throw new Error("Unknown Worker registration");
if (typeof process.send !== "function") throw new Error("Worker child requires its owning manager IPC channel");
const stopWatchingParent = watchParent();
process.on("exit", stopWatchingParent);
// Same DB/Redis target shares a lock even across releases and start commands.
const targets = ["DATABASE_URL", "REDIS_URL"].map(key => {
  const u = new URL(process.env[key]); u.username = ""; u.password = ""; return u.toString();
});
const scope = createHash("sha256").update(JSON.stringify(targets)).digest("hex").slice(0, 24);
const directory = path.join(tmpdir(), `erp-worker-locks-${process.getuid?.() ?? "user"}`);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const lock = path.join(directory, `${scope}-${item.id}.lock`);
// 单实例锁获取：损坏/空/陈旧锁一律安全回收重建，绝不因解析失败卡死 worker。
// 判定逻辑为纯函数（worker-lock-lib.mjs），此处只负责 IO（读文件/kill/unlink）。
const isPidAlive = pid => {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === "ESRCH") return false;
    throw error; // EPERM 等异常不可当作"已死"，否则会误删他人锁。
  }
};
let fd;
for (let attempt = 0; attempt < 5 && fd === undefined; attempt++) {
  try { fd = openSync(lock, "wx", 0o600); break; }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const raw = readFileSync(lock, "utf8");
    const owner = parseLockOwner(raw);
    const decision = decideLockAction({
      raw,
      pid: owner?.pid ?? null,
      canonical: owner?.canonical ?? null,
      isPidAlive,
      readCurrent: () => { try { return readFileSync(lock, "utf8"); } catch { return null; } },
    });
    if (decision.action === "owned") {
      console.error(`[${item.id}] already running (pid ${decision.pid}); stop its owning manager before starting another`);
      process.exit(73);
    }
    if (decision.action === "reclaim") {
      // CORRUPT_OR_EMPTY / STALE_OWNER：内容已在 decideLockAction 内做过二次校验，
      // 这里再次确认未变后删除，避免删掉并发进程刚写入的有效锁。
      try {
        if (readFileSync(lock, "utf8") === raw) unlinkSync(lock);
      } catch { /* 已被其它进程清理，下一轮 open 会重新判定 */ }
      continue;
    }
    // retry：锁在判定期间被并发替换，本轮不动它，重试。
  }
}
if (fd === undefined) throw new Error("Unable to acquire Worker lock after retries");
writeSync(fd, JSON.stringify({ pid: process.pid }));
process.on("exit", () => {
  closeSync(fd);
  try { if (JSON.parse(readFileSync(lock, "utf8")).pid === process.pid) unlinkSync(lock); } catch { /* Stale lock is checked on next start. */ }
});
process.env.ERP_WORKER_REGISTRATION = item.id;
await import(pathToFileURL(path.join(projectRoot, item.entry)).href);
