#!/bin/sh
# 生成可托管的部署包 deploy/（Node 服务端 + 站点资源），供「发布为应用」上传。
#
# 为什么需要这个脚本：
#   * 沙箱里只跑编译后的 JS（不依赖 tsx / TypeScript），依赖只有 express + ws；
#   * 前端目录固定放在 deploy/site，由 DDT_DIST_ROOT=site 指向；
#   * 服务端通过 PORT 环境变量监听，并绑定 0.0.0.0（见 server-node/src/config.ts）。
#
# 用法：sh scripts/build-deploy.sh && cd deploy && PORT=8123 npm start
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/deploy"
cd "$ROOT"

rm -rf "$OUT"
mkdir -p "$OUT/server-node/src"

# 1) 服务端 TypeScript -> 纯 JS（保留 src 层级：engine-loader 依赖 ../../ 解析前端根目录）
npx tsc -p server-node/tsconfig.json \
  --noEmit false \
  --rootDir server-node/src \
  --outDir "$OUT/server-node/src" \
  --declaration false \
  --sourceMap false

# 2) SQLite 迁移随包发布（db.ts 启动时逐条执行）
cp -R server-node/migrations "$OUT/server-node/migrations"

# 3) 站点资源：用硬链接做只读快照，避免复制 50MB+ 的炮弹/爆炸帧
cp -al dist "$OUT/site"
# 测试截图与文档不进包（37MB，运行时用不到）
rm -rf "$OUT/site/screenshots" "$OUT/site/docs"

# 4) 部署包的 package.json（沙箱里 npm install 后 npm start 即可）
cat > "$OUT/package.json" <<'JSON'
{
  "name": "boomboom-eight-weapons",
  "version": "3.0.0",
  "private": true,
  "type": "module",
  "description": "八种原版武器形态的回合制炮战（Node 服务端 + 浏览器客户端，同一份引擎规则）",
  "engines": { "node": ">=20" },
  "scripts": {
    "start": "DDT_DIST_ROOT=site node server-node/src/index.js"
  },
  "dependencies": {
    "express": "^5.3.0",
    "ws": "^8.23.1"
  }
}
JSON

echo "deploy/ 已生成：$(du -sh "$OUT" | cut -f1)"
