#!/usr/bin/env sh
# LIGHTCYCLES 离线部署包 · 导出脚本
# 在「有网络、已安装 Docker」的机器上运行：构建镜像 → 导出镜像 tar.gz → 组装离线安装包
#
# 用法：
#   sh docker/export-offline.sh
# 可选环境变量：
#   PLATFORM=linux/amd64   目标平台（默认 linux/amd64；ARM 服务器用 linux/arm64）
#   TAG=2.0.0              镜像标签（默认取 package.json 的 version）
#   NODE_IMAGE=node:22-alpine  构建基础镜像（内网可换成镜像仓库地址）
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT_DIR"

VERSION=$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -n 1)
[ -n "$VERSION" ] || VERSION=2.0.0
TAG=${TAG:-$VERSION}
PLATFORM=${PLATFORM:-linux/amd64}
NODE_IMAGE=${NODE_IMAGE:-node:22-alpine}
ARCH=${PLATFORM#*/}
IMAGE="lightcycles-neon:${TAG}"
BUNDLE_NAME="lightcycles-offline-${VERSION}-${ARCH}"
BUNDLE_DIR="dist/${BUNDLE_NAME}"
IMG_FILE="lightcycles-neon_${VERSION}_${ARCH}.tar.gz"

if ! command -v docker >/dev/null 2>&1; then
  echo "未找到 docker 命令：请在已安装 Docker 的机器上执行本脚本。" >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Docker 服务未运行或当前用户无权访问 docker，请先启动 Docker。" >&2
  exit 1
fi

echo "[1/4] 构建镜像 ${IMAGE}（平台 ${PLATFORM}，基础镜像 ${NODE_IMAGE}）…"
docker build --platform "$PLATFORM" --build-arg "NODE_IMAGE=${NODE_IMAGE}" -t "$IMAGE" .

echo "[2/4] 导出镜像并压缩（${IMG_FILE}）…"
rm -rf "$BUNDLE_DIR"
mkdir -p "$BUNDLE_DIR"
docker save "$IMAGE" | gzip -9 > "${BUNDLE_DIR}/${IMG_FILE}"

echo "[3/4] 组装离线安装包（安装脚本 / 部署文档）…"
cp docker/install-offline.sh "${BUNDLE_DIR}/install-offline.sh"
chmod +x "${BUNDLE_DIR}/install-offline.sh"

# 离线包内附带完整说明文档（部署方式、备份恢复、常见问题都写在 README.md）
cp README.md "${BUNDLE_DIR}/README.md"

echo "[4/4] 生成 SHA256SUMS 并打包为单个压缩文件…"
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$BUNDLE_DIR" && sha256sum "$IMG_FILE" install-offline.sh README.md > SHA256SUMS)
elif command -v shasum >/dev/null 2>&1; then
  (cd "$BUNDLE_DIR" && shasum -a 256 "$IMG_FILE" install-offline.sh README.md > SHA256SUMS)
else
  echo "提示：未找到 sha256sum / shasum，跳过 SHA256SUMS 生成（安装脚本会自动跳过校验）。"
fi

tar -czf "dist/${BUNDLE_NAME}.tar.gz" -C dist "$BUNDLE_NAME"

echo ""
echo "离线包已生成："
echo "  目录：dist/${BUNDLE_NAME}/"
echo "  单文件：dist/${BUNDLE_NAME}.tar.gz"
echo ""
echo "拷贝到离线服务器后执行："
echo "  tar -xzf ${BUNDLE_NAME}.tar.gz"
echo "  cd ${BUNDLE_NAME} && sh install-offline.sh"
