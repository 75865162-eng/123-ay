#!/usr/bin/env bash
# Codespaces 首次创建时自动执行：编译后端 jar + 前端 dist，拉起 Wimoor P0 栈。
# 注意：Codespaces 是从 GitHub 全新 clone，jar/dist 都不在仓库，必须现场编译。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WM="$ROOT/wimoor"
UI="$WM/wimoor-ui"
P0="$ROOT/deploy/wimoor-p0"
LOG=/tmp/wimoor-codespace-bootstrap.log
: > "$LOG"
log() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$LOG"; }

log "== 0/5 环境 =="
java -version 2>&1 | head -1 | tee -a "$LOG"
mvn -version 2>&1 | head -1 | tee -a "$LOG"
node -v 2>&1 | tee -a "$LOG"
export JAVA_HOME=/usr/lib/jvm/java-11-openjdk-amd64

log "== 1/5 编译前端 =="
cd "$UI"
npm install --no-audit --no-fund >>"$LOG" 2>&1
npm run build >>"$LOG" 2>&1
mkdir -p "$P0/html"
cp -r dist/* "$P0/html/"
log "   前端 dist 已生成"

log "== 2/5 编译后端（Maven，跳过测试）=="
cd "$WM"
mvn -q -DskipTests -Dmaven.test.skip=true clean package >>"$LOG" 2>&1
log "   后端 jar 已生成"

log "== 3/5 拉起基础设施 =="
cd "$P0" && docker compose up -d >>"$LOG" 2>&1
for i in $(seq 1 60); do
  docker exec wm-p0-mysql mysql -uroot -p123456 -e "SELECT 1" >/dev/null 2>&1 && break
  sleep 1
done
for i in $(seq 1 60); do
  curl -s -o /dev/null http://127.0.0.1:8848/nacos/v1/console/health/readiness && break
  sleep 1
done
log "   容器已就绪"

log "== 4/5 启动后端 =="
bash "$P0/deploy.sh" start >>"$LOG" 2>&1

log "== 5/5 验证 =="
printf '前端=' | tee -a "$LOG"; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/ | tee -a "$LOG"
printf '登录=' | tee -a "$LOG"; curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8080/admin/api/v1/auth/login -H 'Content-Type: application/json' -d '{"account":"admin@wimoor.com","password":"123456"}' | tee -a "$LOG"
printf 'AI=' | tee -a "$LOG"; curl -s http://127.0.0.1:8080/ai/api/v1/health | tee -a "$LOG"; echo '' | tee -a "$LOG"
log "完成。前端端口 8080（Codespaces 自动转发，需在端口面板设为 Public 才能匿名外网访问）"
log "账号: admin@wimoor.com / 123456"
