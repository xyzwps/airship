# fluyt 构建入口 —— 这个仓库里命令的唯一真源
#
# 0.5 模型：fluyt 应用 = 标准 Electron 应用（用 Electron 自己的手脚架开发、构建）。
# fluyt 只提供两样东西：构建 CLI（把可运行的 Electron 应用目录连投影清单 stage 成可安装目录）与共享运行时
# （装一次的 Electron，按已安装的应用目录启动应用）。没有 SDK、没有 bridge、没有 host DOM。
#
#   just                  列出全部配方
#   just build-apps       构建各应用到 dist-apps/<id>/
#   just dev <app>        以开发模式跑应用（Vite dev server + Electron；app 是 src/apps/fluyt-<app>）
#   just start <id>       用 runtime 跑构建好的包（最接近装好的 runtime）
#   just shot [id]        用 runtime 的 --shot 截一帧（验"产物真能跑起来"）
#   just build-runtime    打 runtime 安装包并自检（Windows NSIS / Linux .deb；包里内嵌 Fluyt Shop 首次安装载荷）
#   just release-payload  runtime 包 + 全部应用 → 安装包、release/zips 与 tap payload
#   just merge-tap <dir>  把 release/tap-payload 合并进一个 tap 仓库检出
#   just publish-missing  只把 npm 上还没有的版本推上去
#   just check            提交前一轮（类型 + 单测）

set shell := ["bash", "-cu"]
set windows-shell := ["C:/Program Files/Git/bin/bash.exe", "-cu"]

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
    node code/publish-missing.mjs --all

# 只把 npm 上还没有的版本推上去（contract → cli；发布 workflow 重复跑安全）
publish-missing: build-libs
    node code/publish-missing.mjs

# 构建各应用到 dist-apps/<id>/：每个 src/apps/<id> 是显式 Electron 项目，交给 @fluyt/cli build
build-apps: clean-apps build-libs
    for dir in src/apps/*/; do node src/cli/bin/fluyt.mjs build "$dir" --out dist-apps; done

clean-apps:
    rm -rf dist-apps

# 构建 Fluyt Shop：runtime 包会带上它，首次安装 runtime 时一并装进 apps/fluyt-shop
build-shop: build-libs
    node src/cli/bin/fluyt.mjs build src/apps/fluyt-shop --out dist-apps

# 编译 runtime（只有 main 一个目标；runtime 没有自己的 preload / renderer）
compile: build-libs
    rm -rf src/runtime/out
    {{vite}} build src/runtime

# 开发模式跑应用：just dev dago（只接受 src/apps/fluyt-<app> 的短名）
dev app: build-libs
    test -d "src/apps/fluyt-{{app}}" || { echo "unknown app: {{app}} (available: $(ls src/apps | sed 's/^fluyt-//' | tr '\n' ' '))" >&2; exit 1; }
    node src/cli/bin/fluyt.mjs dev "src/apps/fluyt-{{app}}"

# 用 runtime 跑构建好的应用目录：just start fluyt-hello
start id: compile build-apps
    {{electron}} src/runtime "{{justfile_directory()}}/dist-apps/{{id}}"

# 截图一帧验产物：just shot [id]
shot id='fluyt-hello': compile build-apps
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

# 打 runtime 包并自检：清场 → 构建 Shop 载荷 → 编译 → NSIS（Windows）或 unpacked + .deb（Linux）→ 验包 + 写 .sha256
build-runtime: clean-release build-shop compile
    case "$(uname -s)" in \
      MINGW*|MSYS*|CYGWIN*) \
        ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
        ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
        {{builder}} --projectDir src/runtime --win nsis ;; \
      *) \
        ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
        ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
        {{builder}} --projectDir src/runtime --linux dir && \
        node code/make-deb.mjs ;; \
    esac
    node code/verify-installer.mjs

clean: clean-apps clean-release

# 出一份可发布的 runtime 安装包（Windows NSIS / Linux .deb，内嵌 Fluyt Shop 首次安装载荷）
build: clean build-runtime

verify-installer:
    node code/verify-installer.mjs

# 发布载荷：runtime 包 + 全部应用构建 → release/ 里的安装包、应用 zip 与 tap payload（tap-payload/）
release-payload: build-runtime build-apps
    node code/make-release.mjs runtime-entry
    node code/make-release.mjs apps-payload

# 把 release/tap-payload 合并进一个 tap 仓库检出（apps.json 数组按 id 合并，runtime.json 同版本合并平台资产，icons 复制）
merge-tap dir:
    node code/make-release.mjs merge-tap --tap "{{dir}}" --payload release/tap-payload
