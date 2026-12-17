# 飞船（airship）构建入口 —— 这个仓库里命令的唯一真源
#
# 0.5 模型：airship 应用 = 标准 Electron 应用（用 Electron 自己的手脚架开发、构建）。
# airship 只提供两样东西：构建 CLI（把可运行的 Electron 应用目录连投影清单 stage 成可安装目录）与共享运行时
# （装一次的 Electron，按已安装的应用目录启动应用）。没有 SDK、没有 bridge、没有 host DOM。
#
#   just                  列出全部配方
#   just build-apps       构建各应用到 dist-apps/<id>/
#   just dev <app>        以开发模式跑应用（Vite dev server + Electron；app 是 src/apps/airship-<app>）
#   just start <id>       用 runtime 跑构建好的包（最接近装好的 runtime）
#   just shot [id]        用 runtime 的 --shot 截一帧（验"产物真能跑起来"）
#   just build-runtime    打 runtime 安装包并自检
#   just app-installer <id>  裹那一应用的每用户安装器
#   just installers       全部应用的安装器
#   just release-payload  runtime 包 + 全部应用 → 安装包、release/zips 与 tap payload
#   just merge-tap <dir>  把 release/tap-payload 合并进一个 tap 仓库检出
#   just publish-missing  只把 npm 上还没有的版本推上去
#   just check            提交前一轮（类型 + 单测）

set shell := ["C:/Program Files/Git/bin/bash.exe", "-cu"]

bin := "./node_modules/.bin"
runtimeBin := "src/runtime/node_modules/.bin"
builder := runtimeBin + "/electron-builder"
electron := runtimeBin + "/electron"
vite := runtimeBin + "/electron-vite"
vitest := bin + "/vitest"

default:
    @just --list

tasks:
    @just --list

# 把 contract 编成发布形态（dist/ 的 JS + d.ts）；包装器、runtime 与测试都读这一份
build-libs:
    node code/build-libs.mjs

# 把基础包推到 npm：contract → cli（registry 按 .npmrc > 全局默认解析，不写死）
publish: build-libs
    cd src/shared/contract && pnpm publish --no-git-checks
    cd src/cli && pnpm publish --no-git-checks

# 只把 npm 上还没有的版本推上去（contract → cli；发布 workflow 重复跑安全）
publish-missing: build-libs
    node code/publish-missing.mjs

# 构建各应用到 dist-apps/<id>/：每个 src/apps/<id> 是显式 Electron 项目，交给 @airship/cli build
build-apps: clean-apps build-libs
    for dir in src/apps/*/; do node src/cli/bin/airship.mjs build "$dir" --out dist-apps; done

clean-apps:
    rm -rf dist-apps

# 编译 runtime（只有 main 一个目标；runtime 没有自己的 preload / renderer）
compile: build-libs
    rm -rf src/runtime/out
    {{vite}} build src/runtime

# 开发模式跑应用：just dev dago（只接受 src/apps/airship-<app> 的短名）
dev app: build-libs
    test -d "src/apps/airship-{{app}}" || { echo "unknown app: {{app}} (available: $(ls src/apps | sed 's/^airship-//' | tr '\n' ' '))" >&2; exit 1; }
    pnpm --filter airship-{{app}} run dev

# 用 runtime 跑构建好的应用目录：just start airship-hello
start id: compile build-apps
    {{electron}} src/runtime "{{justfile_directory()}}/dist-apps/{{id}}"

# 截图一帧验产物：just shot [id]
shot id='airship-hello': compile build-apps
    mkdir -p shots
    {{electron}} src/runtime --shot "{{justfile_directory()}}/shots/{{id}}.png" "{{justfile_directory()}}/dist-apps/{{id}}"

# 本地预览官网：just site [端口]
site port='4321':
    node code/serve-site.mjs {{port}}

# 类型检查
typecheck: build-libs
    {{bin}}/tsc --noEmit -p tsconfig.node.json

# 全部单测
test: build-libs
    {{vitest}} run

check: typecheck test

# 清掉 release/（宁可没有，不可有旧的）
clean-release:
    rm -rf release

# 打 runtime 安装包并自检：清场 → 编译 → NSIS → 验包 + 写 .sha256
build-runtime: clean-release compile
    ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
    ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
    {{builder}} --projectDir src/runtime --win nsis
    node code/verify-installer.mjs

clean-app-installers:
    node code/clean-installer.mjs apps

# 全部应用的安装器（先构建，再清旧安装器，再逐个裹）
installers: build-apps clean-app-installers
    node code/make-app-installer.mjs

clean: clean-apps clean-release clean-app-installers

# 三样一起出：runtime 安装包 + 各应用的构建目录 + 各应用的安装器
build: clean build-runtime installers

verify-installer:
    node code/verify-installer.mjs

# 发布载荷：runtime 包 + 全部应用构建 → release/ 里的安装包、应用 zip 与 tap payload（tap-payload/）
release-payload: build-runtime build-apps
    node code/make-release.mjs runtime-entry
    node code/make-release.mjs apps-payload

# 把 release/tap-payload 合并进一个 tap 仓库检出（apps.json 数组按 id 合并，runtime.json 覆盖，icons 复制）
merge-tap dir:
    node code/make-release.mjs merge-tap --tap "{{dir}}" --payload release/tap-payload

# 产一个应用的安装器：just app-installer airship-hello
app-installer id: build-libs
    node src/cli/bin/airship.mjs build src/apps/{{id}} --out dist-apps
    node code/make-app-installer.mjs {{id}}
