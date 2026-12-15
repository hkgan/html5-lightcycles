# syntax=docker/dockerfile:1
# LIGHTCYCLES 霓虹光轮 · 运行镜像（零第三方依赖，无需 npm install）
# 基础镜像可通过 --build-arg NODE_IMAGE=... 替换为内网镜像仓库地址
ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE}

LABEL org.opencontainers.image.title="lightcycles-neon" \
      org.opencontainers.image.description="LIGHTCYCLES 霓虹光轮 · 双主题霓虹光轮对战游戏（零依赖 Node 服务）" \
      org.opencontainers.image.version="2.0.0" \
      org.opencontainers.image.licenses="MIT"

# 运行期默认配置（服务端已内置同样的默认值，这里显式声明便于 docker inspect 查看）
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    LC_DATA_DIR=/app/data

WORKDIR /app

# 仅拷贝运行期必需文件：server.js + 前端静态资源 public/ + package.json
# 不拷贝 data/（避免把构建机上的真实用户数据打进镜像），数据目录在容器内单独创建并挂载卷
COPY --chown=node:node package.json server.js ./
COPY --chown=node:node public ./public

# 数据目录（命名卷 / 绑定挂载挂到这里）；属主为 node 用户，命名卷首次创建时继承该属主，非 root 可写
RUN mkdir -p /app/data && chown node:node /app/data

# 以非 root 用户运行
USER node

EXPOSE 3000
VOLUME ["/app/data"]

# 健康检查：/api/crypto/pub 是唯一明文 API，可直接用于探活
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/crypto/pub').then(r=>r.json()).then(j=>process.exit(j&&j.ok?0:1)).catch(()=>process.exit(1))"]

# 服务器已内置 SIGTERM/SIGINT 优雅关闭（结束 SSE 长连接并落盘数据）
STOPSIGNAL SIGTERM
CMD ["node", "server.js"]
