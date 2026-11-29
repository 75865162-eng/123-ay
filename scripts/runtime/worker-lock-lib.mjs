/**
 * 纯函数判定层：Worker 单实例 lock 文件该如何处理。无 IO、无副作用，便于单测。
 *
 * 背景：lock 文件写入是 openSync("wx") 成功后 writeSync 落盘，两步之间若进程
 * 被 SIGKILL / 机器掉电，会留下 0 字节或半写的损坏 lock。旧实现直接
 * JSON.parse 并在失败时抛 "requires manual inspection"，让 worker-child 永久
 * 卡在启动阶段（manager 每 30s 重试也无效），心跳缺失且看门狗无能为力。
 *
 * 判定口径：
 *   - 空文件 / 损坏 JSON / 非法 pid        -> reclaim（视为陈旧锁，安全重建）
 *   - pid 存在且进程存活                   -> owned（真实双实例，拒绝启动 exit 73）
 *   - pid 不存在（ESRCH）且内容未被并发替换 -> reclaim
 *   - pid 不存在但内容已被并发替换          -> retry（不要删别人的新锁）
 *
 * 并发安全：删除前必须确认「当前磁盘内容」与「判定时读到的内容」一致，避免
 * 删掉另一个进程刚写入的有效锁。该确认通过 readStillSame 回调注入。
 */

/** 解析 lock 文件原始内容为 { pid }。返回 null 表示空文件/损坏/非法 pid。 */
export function parseLockOwner(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let owner;
  try {
    owner = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!owner || typeof owner !== "object" || !Number.isInteger(owner.pid) || owner.pid <= 0) {
    return null;
  }
  return { pid: owner.pid, canonical: JSON.stringify(owner) };
}

/**
 * 判定如何处理一个已存在（openSync "wx" 报 EEXIST）的 lock 文件。
 *
 * @param {object} args
 * @param {string} args.raw             判定时读到的 lock 内容
 * @param {number|null} args.pid        解析出的 owner pid；解析失败为 null
 * @param {string|null} args.canonical  重新序列化后的内容，用于内容一致性校验
 * @param {(pid:number)=>boolean} args.isPidAlive 探测 pid 是否存活
 * @param {()=>string} args.readCurrent 读取当前磁盘内容（并发替换校验）
 * @returns {{action:"reclaim"|"owned"|"retry", reason:string, pid?:number}}
 */
export function decideLockAction({ raw, pid, canonical, isPidAlive, readCurrent }) {
  // 空文件 / 损坏 JSON / 非法 pid：陈旧锁，安全回收。
  // 这是本次修复的核心：绝不再因为解析失败而让 worker 永久卡死。
  if (pid === null) {
    return { action: "reclaim", reason: "CORRUPT_OR_EMPTY" };
  }

  // owner 进程仍存活：真实双实例，拒绝启动，交 worker-manager 走 exit 73 分支。
  if (isPidAlive(pid)) {
    return { action: "owned", reason: "LOCK_HELD", pid };
  }

  // owner 进程已死：删除前二次校验内容未被并发替换，避免删掉别人的新锁。
  const expected = canonical ?? JSON.stringify({ pid });
  return readCurrent() === expected
    ? { action: "reclaim", reason: "STALE_OWNER", pid }
    : { action: "retry", reason: "LOCK_REPLACED_CONCURRENTLY", pid };
}
