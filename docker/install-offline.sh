#!/usr/bin/env sh
# LIGHTCYCLES 离线安装脚本（在无外网的部署机上运行；与 lightcycles-neon_*.tar.gz 放在同一目录）
#
# 用法：
#   sh install-offline.sh              首次安装 / 升级（容器不存在时）
#   sh install-offline.sh --replace    重建容器（升级镜像或修改端口/环境变量后使用，数据卷保留）
# 可选环境变量：
#   LC_PORT=3000                宿主机映射端口
#   LC_TZ=Asia/Shanghai         容器时区
#   TRUST_PROXY=1               部署在可信反向代理之后时设为 1（默认 0）
#   LC_CONTAINER=lightcycles    容器名
#   LC_VOLUME=lightcycles-data  数据卷名
set -eu

BUNDLE_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$BUNDLE_DIR"

PORT=${LC_PORT:-3000}
TZ_NAME=${LC_TZ:-Asia/Shanghai}
TRUST_PROXY=${TRUST_PROXY:-0}
CONTAINER=${LC_CONTAINER:-lightcycles}
VOLUME=${LC_VOLUME:-lightcycles-data}
REPLACE=0

for arg in "$@"; do
  case "$arg" in
    --replace) REPLACE=1 ;;
    -h|--help)
      echo "用法: sh install-offline.sh [--replace]"
      echo "可选环境变量: LC_PORT=3000 LC_TZ=Asia/Shanghai TRUST_PROXY=0 LC_CONTAINER=lightcycles LC_VOLUME=lightcycles-data"
      exit 0
      ;;
    *)
      echo "未知参数: $arg（可用参数：--replace / --help）" >&2
      exit 1
      ;;
  esac
done

case "$PORT" in
  ''|*[!0-9]*) echo "LC_PORT 必须是数字端口，例如 LC_PORT=8080 sh install-offline.sh" >&2; exit 1 ;;
esac

if ! command -v docker >/dev/null 2>&1; then
  echo "未找到 docker 命令：请先在本机安装并启动 Docker Engine（离线环境可用系统安装包离线安装 Docker）。" >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Docker 服务未运行，或当前用户无权访问 docker（可尝试用 sudo 执行，或将用户加入 docker 组）。" >&2
  exit 1
fi

# 1) 校验离线包完整性
if [ -f SHA256SUMS ]; then
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c SHA256SUMS >/dev/null || { echo "SHA256 校验失败：离线包可能损坏或被改动，已中止安装。" >&2; exit 1; }
    echo "[1/4] 完整性校验通过（SHA256SUMS）"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -c SHA256SUMS >/dev/null || { echo "SHA256 校验失败：离线包可能损坏或被改动，已中止安装。" >&2; exit 1; }
    echo "[1/4] 完整性校验通过（SHA256SUMS）"
  else
    echo "[1/4] 未找到 sha256 校验工具，跳过完整性校验"
  fi
else
  echo "[1/4] 离线包内未提供 SHA256SUMS，跳过完整性校验"
fi

# 2) 导入镜像
IMG_FILE=$(ls lightcycles-neon_*.tar.gz 2>/dev/null | head -n 1 || true)
if [ -z "$IMG_FILE" ]; then
  echo "当前目录（${BUNDLE_DIR}）未找到 lightcycles-neon_*.tar.gz 镜像包，请确认离线安装脚本与镜像包放在同一目录。" >&2
  exit 1
fi
echo "[2/4] 正在导入镜像 ${IMG_FILE}（需要几十秒）…"
LOAD_OUT=$(docker load -i "$IMG_FILE")
echo "$LOAD_OUT"
IMAGE=$(printf '%s\n' "$LOAD_OUT" | sed -n 's/^Loaded image: //p' | head -n 1)
if [ -z "$IMAGE" ]; then
  # 兼容旧版 docker load 输出：按文件名推断标签
  VER=$(printf '%s\n' "$IMG_FILE" | sed -n 's/^lightcycles-neon_\(.*\)_\([A-Za-z0-9]*\)\.tar\.gz$/\1/p')
  [ -n "$VER" ] && IMAGE="lightcycles-neon:${VER}"
fi
if [ -z "$IMAGE" ]; then
  echo "镜像已导入，但无法自动识别标签，请执行 docker images 查看后手动用 docker run 启动。" >&2
  exit 1
fi
echo "      镜像已导入：${IMAGE}"

# 3) 准备容器与数据卷
if docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  if [ "$REPLACE" = "1" ]; then
    echo "[3/4] 移除已有容器 ${CONTAINER}（数据卷 ${VOLUME} 保留）…"
    docker rm -f "$CONTAINER" >/dev/null
  else
    echo "已存在同名容器 ${CONTAINER}：升级或修改参数请使用 --replace 重建；仅重启请执行 docker restart ${CONTAINER}。" >&2
    exit 1
  fi
else
  echo "[3/4] 数据卷与容器准备中…"
fi
docker volume create "$VOLUME" >/dev/null

echo "[4/4] 启动容器 ${CONTAINER}（宿主机端口 ${PORT} → 容器 3000，数据卷 ${VOLUME}）…"
docker run -d \
  --name "$CONTAINER" \
  --restart unless-stopped \
  --init \
  -p "${PORT}:3000" \
  -e "PORT=3000" \
  -e "HOST=0.0.0.0" \
  -e "LC_DATA_DIR=/app/data" \
  -e "TZ=${TZ_NAME}" \
  -e "TRUST_PROXY=${TRUST_PROXY}" \
  -v "${VOLUME}:/app/data" \
  --read-only \
  --tmpfs /tmp:size=16m,mode=1777 \
  --security-opt no-new-privileges:true \
  --cap-drop ALL \
  --log-driver json-file \
  --log-opt max-size=10m \
  --log-opt max-file=3 \
  "$IMAGE" >/dev/null

# 等待健康检查
printf '      等待服务就绪'
STATUS="starting"
i=0
while [ "$i" -lt 40 ]; do
  STATUS=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$CONTAINER" 2>/dev/null || echo unknown)
  case "$STATUS" in
    healthy|unhealthy|exited|dead) break ;;
  esac
  sleep 1
  i=$((i + 1))
  printf '.'
done
echo ""

case "$STATUS" in
  healthy)
    echo ""
    echo "部署完成，LIGHTCYCLES 霓虹光轮 已就绪："
    echo "  极光霓虹版: http://<服务器IP>:${PORT}/"
    echo "  落日霓虹版: http://<服务器IP>:${PORT}/sunset.html"
    ;;
  *)
    echo "容器当前状态：${STATUS}（可能仍在启动）。请执行 docker logs ${CONTAINER} 查看日志，或用 docker ps 稍后确认。" >&2
    ;;
esac
echo ""
echo "常用命令："
echo "  docker logs -f ${CONTAINER}      查看日志"
echo "  docker restart ${CONTAINER}      重启（数据保留）"
echo "  docker rm -f ${CONTAINER}        停止并删除容器（数据仍在数据卷 ${VOLUME} 中）"
