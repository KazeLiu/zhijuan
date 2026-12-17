# 用 Docker Compose 部署知卷

在一台装有 Docker Engine 和 Compose v2 的服务器上，运行一个应用容器即可使用。Windows、macOS 可用 Docker Desktop 的 **Linux 容器**模式。不需要另外安装 Node.js、pnpm、SQLite 服务或 Redis。

服务仍只面向可信内网，身份机制仍是姓名登录。不要直接把端口开放到公网。

## 在 Ubuntu 24.04 离线部署

部署服务器需预先安装 Docker Engine 和 Compose v2，能够运行 Linux 容器。离线应用包不包含 Docker 安装包。普通 JSON 导入和组卷不依赖模型服务或文档解析工具。

以下交付约定使用 `linux/amd64` 镜像，适用于 x86_64 服务器。先运行 `uname -m`，结果应为 `x86_64`；如果是 `aarch64`，需要另行构建 ARM64 镜像，不能直接使用此包。宿主机是 Ubuntu 24.04，不要求容器基础系统也是 Ubuntu。

部署时将以下文件放在同一个目录：

```text
zhijuan-offline/
├── zhijuan-image.tar       应用镜像，包含运行时与依赖
├── compose.yaml           启动配置
├── .env.example           可选配置模板
└── docker-deployment.md   本文档
```

镜像不包含开发机的数据库、上传资料或模型凭据。首次安装会创建空数据库；如需搬迁已有数据，按下文的数据迁移步骤操作。

需要修改管理员姓名或端口时，先按本文「修改管理员与访问端口」一节创建 `.env`；使用默认值时不必创建。确认 `../data` 尚不存在，在 `compose.yaml` 所在目录执行：

```sh
docker load -i zhijuan-image.tar
mkdir -m 700 ../data
docker compose run --rm --no-deps --user 0 zhijuan chown node:node /app/data
docker compose up -d --no-build --pull never
docker compose ps
```

没有 Docker 操作权限时，在 Docker 命令前加 `sudo`。加载后应能看到 `compose.yaml` 中 `image` 指定的镜像标签；启动不需要访问 Docker Hub、npm 或获取源码，不要在离线服务器上执行 `--build`。

等容器状态变为 `healthy` 后，打开 `http://服务器内网IP:4310`，默认管理员姓名为 `管理员`。服务默认时区为 `Asia/Shanghai`。健康检查和日志可在服务器上查看：

```sh
curl -fsS http://127.0.0.1:4310/api/health
docker compose logs --tail=100 zhijuan
```

健康接口应返回 `data.ok: true`。若修改了端口，请同步修改访问地址。只对可信内网开放服务端口；Docker 发布端口可能绕过 UFW 规则，不要仅凭 UFW 的默认策略判断端口是否对公网关闭。

离线更新时，在原部署目录保留 `.env` 和 Compose 项目名，先按下文备份，必要时把数据搬到 `../data`。将新镜像文件复制到部署目录，把原 Compose 的 `image` 改为包内标签，再执行：

```sh
docker load -i zhijuan-image.tar
docker compose up -d --no-build --pull never --force-recreate
docker compose ps
```

## 从源码构建部署

```sh
git clone https://github.com/KazeLiu/zhijuan.git
cd zhijuan
docker compose build
mkdir -m 700 ../data
docker compose run --rm --no-deps --user 0 zhijuan chown node:node /app/data
docker compose up -d --no-build
```

以上用于 `../data` 尚不存在的新部署。首次构建需要访问 Docker Hub 和 npm 包仓库。之后打开 `http://服务器内网IP:4310`，默认管理员姓名为 `管理员`。进入题库导入 JSON 或人工录题后即可组卷，无需模型设置。

查看运行状态和启动日志：

```sh
docker compose ps
docker compose logs --tail=100 zhijuan
```

容器健康检查访问 `/api/health`；启动成功后应显示 `healthy`。首次启动会自动建库并执行迁移，启动失败时先查看日志中的迁移或权限错误。

## 修改管理员与访问端口

默认配置即可启动，不要求创建 `.env`。需要修改时，在 `compose.yaml` 所在目录创建 `.env`，已有文件则只修改相关字段，不要覆盖原配置：

```dotenv
NUXT_ADMIN_NAMES='["张三","李四"]'
PORT=4310
NUXT_SESSION_TTL_DAYS=7
NUXT_SESSION_COOKIE_NAME=zj_session
```

修改后运行 `docker compose up -d`，Compose 会重建需要更新环境变量的容器，宿主机数据目录保留。单独执行 `docker compose restart` 不会重新读取新的容器环境变量。

- `PORT` 控制宿主机访问端口，容器内部固定使用 4310。
- 管理员名单必须是 JSON 字符串数组，姓名完整匹配。
- Compose 将宿主机 `../data` 挂载到容器 `/app/data`；主机 `.env` 中的 `NUXT_DATA_DIR` 仅用于原生 Node 部署，不会改变此挂载。

## 启用题目转 JSON

在管理端「模型设置」配置、测试并保存内网模型。已有旧版模型配置时，保留数据库即可沿用。若希望部署时提供初始配置，可在部署目录的 `.env` 设置以下环境变量；数据库已有接口地址时，以页面保存的配置为准：

```dotenv
NUXT_CONVERSION_MODEL_BASE_URL=http://模型服务器:8000/v1
NUXT_CONVERSION_MODEL_ID=模型服务中的实际模型ID
NUXT_CONVERSION_MODEL_API_KEY=
```

无鉴权的内网模型可留空 API Key。模型在 Docker 宿主机上时可用 `host.docker.internal`，模型必须监听容器可访问的地址。升级已有部署时，把新 Compose 中的模型环境变量和宿主机映射合并到现有 `compose.yaml`，按下文保留数据后再重建容器。有反向代理时，让转换请求可以等待单次模型调用（最多 5 分钟）。

## 数据放在哪里

`../data` 相对于 `compose.yaml` 所在目录。例如 Compose 文件位于 `/srv/zhijuan/app/compose.yaml`，数据在宿主机的 `/srv/zhijuan/data`：

```text
/app/data/
├── db/zhijuan.sqlite
└── uploads/
```

考试、题库、答卷、会话、模型设置和旧资料都在这个目录中。镜像仅包含构建产物，容器以非 root 的 `node` 用户运行，需要对数据目录具有读写权限。

重建容器不会删除宿主机目录。旧版本使用的可能是命名卷（例如 `zhijuan_data`）或容器内目录，切换挂载前必须先备份。不要用多个应用实例同时访问同一份 SQLite 数据；换 Compose 项目名并不会隔离同一个 `../data`。

## 更新前先备份

在没有考生进行考试时，用旧 Compose 查询实际挂载，再停止并备份。使用一个尚不存在的备份目录：

```sh
docker inspect --format '{{range .Mounts}}{{println .Type .Destination .Source}}{{else}}无挂载{{end}}' "$(docker compose ps -aq zhijuan)"
docker compose stop zhijuan
docker compose cp zhijuan:/app/data ../zhijuan-backup-before-upgrade
test -s ../zhijuan-backup-before-upgrade/db/zhijuan.sqlite
```

备份目录中应直接包含 `db` 与 `uploads`，同时保留 SQLite 的 `-wal`、`-shm` 文件（如有）。备份含有模型凭据与答卷，只允许管理员读取，不要提交到 Git 或放进 Web 根目录。

旧容器已经挂载了同一个宿主机目录时，用原目录继续更新，不重复复制。若旧容器使用命名卷、容器内目录或另一个路径，保持旧服务停止；**先把完整备份复制到尚不存在的 `../data`，再重建容器**。例如：

```sh
mkdir -m 700 ../data && sudo cp -a ../zhijuan-backup-before-upgrade/. ../data/
```

如果 `../data` 已存在，先核实其中的数据，不要覆盖或混合数据库。把原 Compose 的挂载改成 `../data:/app/data`，备好新镜像后执行 `docker compose run --rm --no-deps --user 0 zhijuan chown -R node:node /app/data`，然后启动。确认旧题库和考试记录可见前，保留旧数据卷及完整备份；没有挂载的旧容器尤其不能在备份前重建。

源码部署更新代码并重新构建；离线部署改用本文开头的加载新镜像命令：

```sh
git pull --ff-only
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 zhijuan
```

新版本启动时自动执行追加迁移。迁移 014 增加情景题快照字段并停止旧 AI 任务，不清空旧题、试卷或成绩。需要回退数据库时使用升级前备份，不要只替换为旧镜像后继续写已经升级的数据。

迁移 `020-mistake-counts` 给个人刷题错题增加计数，另表保存个人考试错题在练习后的计数。已有错题均从 1 开始，后续重启保留已更新的计数。原答卷、成绩和管理员统计不变。

本版包含迁移 `007-bank-keys-and-regrading`：修复题库查重键，并按当前标准重新核算已交卷答卷的自动分及总分，保留人工复核分。若日志提示题库重复条目并列出 ID，迁移会回滚并停止启动，不会自动合并或删除题目；先用升级前版本在题库中核对并处理这些重复条目，再升级。首次升级务必保留完整数据备份。

迁移 `008-bank-direct-activation` 取消题库审核，将旧的待审核题直接启用，主动停用的题目保持停用。新建、入库和编辑已启用题后均可直接组卷。

历史迁移 `012-blank-corrections` 的纠错记录继续保留。新版填空每空只维护一个标准答案，忽略大小写和首尾空白，不再提供同义答案批量纠错入口；人工复核改分仍可使用。

迁移 `013-marked-source-rules` 为来源目录追加可空的标记规则字段，供 ★ 熟记继承和指定位置填空使用。旧来源仍按原规则使用，不自动转换旧题、修改同源分组或重判历史答卷。

## 把原生 Node 部署的数据搬进 Docker

先完成应用镜像的构建或离线加载。停止原 Node 服务，备份原配置 `NUXT_DATA_DIR` 指向的**整个数据目录**。以下示例假设备份已放在 `../zhijuan-original-data`，其内部直接包含 `db` 与 `uploads`，且 `../data` 尚不存在。

```sh
mkdir -m 700 ../data && sudo cp -a ../zhijuan-original-data/. ../data/
docker compose run --rm --no-deps --user 0 zhijuan chown -R node:node /app/data
docker compose up -d --no-build
```

原生服务与容器服务不要同时写同一份数据库。

### 将备份恢复到独立目录

在原目录停止当前容器后，保留原数据。将 Compose 文件放到新的父目录下，例如 `/srv/zhijuan-restore/app/compose.yaml`。确认新位置的 `../data` 尚不存在，且 Compose 指向已加载的兼容镜像。进入新的 Compose 目录后执行：

```sh
mkdir -m 700 ../data && sudo cp -a /绝对路径/zhijuan-backup-before-upgrade/. ../data/
docker compose -p zhijuan-restore run --rm --no-deps --user 0 zhijuan chown -R node:node /app/data
docker compose -p zhijuan-restore up -d --no-build
```

将示例中的备份路径换成实际绝对路径。使用未占用的项目名，恢复后继续用同一项目名管理该实例；确认恢复正确前不删除原数据。

## 内网无法联网时分发镜像

以下命令供制作离线包的人执行，不需要在离线部署服务器上执行。构建机器需要能访问 Docker Hub 和 npm，并支持构建目标平台镜像。为 Ubuntu 24.04 x86_64 服务器明确指定 `linux/amd64`：

```sh
docker buildx build --platform linux/amd64 --load -t zhijuan:local .
docker save -o zhijuan-image.tar zhijuan:local
```

默认基础镜像为 `node:22-bookworm-slim`。构建环境需要使用已有的可信镜像源时，可通过 `--build-arg NODE_IMAGE=镜像源地址/library/node:22-bookworm-slim` 指定，不必修改 Docker 服务的全局设置。正式交付建议使用独立版本标签，并将交付目录中 `compose.yaml` 的 `image` 改为同一标签；交付配置可移除 `build` 字段，防止部署者误触源码构建。

将 `zhijuan-image.tar`、`compose.yaml`、`.env.example` 和本部署文档一起交付。不要把开发机真实 `.env`、`data/` 或模型凭据放进包。部署者按本文开头的离线部署步骤加载和启动即可。

离线目标机不需要源码或 pnpm。镜像不含原有资料和模型配置，要搬数据时按前文操作。镜像中的 Linux 可执行文件必须匹配目标 CPU 架构，不能把 x86_64 镜像直接拿到 ARM64 服务器运行。

当前提供本地构建与离线导出方式，没有发布到 Docker Hub 或 GHCR。

## 已有 nginx 时反向代理

在宿主机使用 nginx 时，可将 Compose 的端口映射改为 `127.0.0.1:4310:4310`，只通过 nginx 暴露内网入口。下面的 `server_name` 需要替换为实际内网域名，HTTPS 可在 nginx 上配置：

```nginx
server {
    listen 80;
    server_name zhijuan.intranet;
    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:4310;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

必须保留浏览器访问时的 Host（含非默认端口），否则写请求会被现有同源校验拒绝。不要把 `/app/data` 或宿主机备份目录设为静态资源路径。

## 配置依据

- [Nuxt Node Server 部署](https://nuxt.com/docs/4.x/getting-started/deployment)：生产运行 `.output/server/index.mjs`。
- [Docker 持久化卷](https://docs.docker.com/engine/storage/volumes/)与 [Compose 卷定义](https://docs.docker.com/reference/compose-file/volumes/)：容器与数据独立管理。
- [Docker 文件复制](https://docs.docker.com/reference/cli/docker/container/cp/)：停止状态复制、目录层级与文件所属用户。
- [Ubuntu 安装 Docker Engine](https://docs.docker.com/engine/install/ubuntu/)：Ubuntu 24.04 支持与发布端口的防火墙限制。
- [Docker 镜像加载](https://docs.docker.com/reference/cli/docker/image/load/)与 [Buildx 平台构建](https://docs.docker.com/reference/cli/docker/buildx/build/)：离线导入与目标 CPU 架构。

离线包的镜像标签、源码基线、包含的工作区改动和迁移版本以同包 `BUILD-INFO.txt` 为准。更新现有部署时只合并镜像标签与必要配置，保留原 `.env` 和 Compose 项目名，按上文确认数据目录。
