# Fluyt · 给代理的说明

fluyt（0.5 模型）是一个**共享 Electron 运行时**加一套**构建工具**：

- Windows 与 Linux（Debian 系列 / freedesktop 桌面）都支持；用户侧应用/数据统一落在 `~/.fluyt` 一棵树。
  Windows runtime 也在 `~/.fluyt/runtime`；Linux runtime 是系统级 `.deb`（`/opt/fluyt` + `/usr/bin/fluyt-runtime`）。
- 用户用自己习惯的 Electron 手脚架写标准 Electron 应用（自己的 main / preload / 渲染页 / 窗口外观），
  **不需要 fluyt SDK，也不需要改应用代码**；同一个应用目录既能直接 `electron <dir>` 跑，也能构建出 fluyt 可安装目录。
- `fluyt build` 把一个**可运行的 Electron 应用目录**校验后原样 stage 到 `<out>/<id>/`，在根上多写一份
  投影的 `fluyt.json` 清单。没有 `.fluyt` 归档包，也没有运行期解压。
- **runtime 包携带 Fluyt Shop 首次安装载荷**：Windows 安装器把随包的 `fluyt-shop` 铺进
  `~/.fluyt/apps/fluyt-shop/` 并建快捷方式；Linux `.deb` 把 Shop 种子放在 `/usr/share/fluyt/fluyt-shop`，
  `/usr/bin/fluyt-shop` 启动包装器在首次启动时铺进当前用户的 `~/.fluyt/apps/fluyt-shop/`（已有 Shop 保留，
  之后由 Shop 自升级），并用 `/usr/share/applications/fluyt-fluyt-shop.desktop` 提供启动器。
  **其余应用只通过 Shop 安装 / 升级 / 卸载**，不再有独立的每应用安装器。
- 装一次 runtime（也是 Electron），从应用快捷方式 / 启动器启动时由它从已安装的应用目录加载：校验清单、把
  `userData` 指到每个应用自己的数据目录、补上 Windows 任务栏身份 / Linux desktop name，然后把应用自己的
  main 入口 import 进来。
- 没有 SDK、没有桥、没有宿主 DOM、没有 preload 注入、没有单实例转发；一个应用一次启动，一个应用一棵进程树。
- **软件源是一个 git 仓库（tap）**：`apps.json`（应用数组）+ `runtime.json` + `icons/`，默认
  `git@github.com:xyzwps/fluyt-tap.git`（可换成任意镜像 git 地址）。**Fluyt Shop**（`src/apps/fluyt-shop`）
  读 tap，负责安装 / 升级 / 卸载 / 启动应用、自升级与 runtime 升级；发布工具生成 tap 条目，GitHub Actions
  负责出包、发 npm、建 Release 并更新 tap。

这里只写"不照做就会做错"的事；架构理由见 [docs/architecture.md](docs/architecture.md)。

## 动手之前

1. **仓库级命令只走 justfile**。根 `package.json` 没有 `scripts`，别再往回加；`just` 不带参数列出全部配方。
   各 `src/apps/<id>/package.json` 是标准 Electron 项目，可以带自己的 `build` / `start` 脚本。
2. **删旧就删干净**：这是 0.5 的 clean-break 分支（`0.5.0-snapshot`），不保留兼容垫片、不再维护旧 SDK 时代的
   规格册 / 用例编号 / 应用清单。
3. 工作树里可能有别人正在改的东西。不是你这轮改的文件别动。
4. 系统级动作（装/卸、删 `~\.fluyt` 下的数据、重启 explorer 等）**只给命令让使用者执行**，别自己跑。

## 命令

```
just build-libs        编 @fluyt/contract 到 dist/（读契约的配方都先走这条）
just build-apps        构建 src/apps/* 到 dist-apps/<id>/（含投影 fluyt.json 的可安装目录）
just compile           编译 runtime（src/runtime/out/main/index.js，只有 main 一个目标）
just dev <app>         以开发模式跑应用（Vite dev server + Electron；app 是 src/apps/fluyt-<app>）
just start <id>        用 runtime 跑 dist-apps/<id>/（最接近装好后的形态）
just shot [id]         用 runtime 的 --shot 截一帧到 shots/<id>.png
just test              单测（vitest）
just typecheck         类型检查（tsconfig.node.json）
just check             typecheck + test
just build-runtime     构建 Fluyt Shop 载荷并打 runtime 包（Windows NSIS / Linux .deb，输出 release/）后自检
just build             clean → build-runtime
just verify-installer  出包自检
just publish           contract → cli 依次发 npm（先 build-libs）
just publish-missing   只把 npm 上还没有的版本推上去（发布 workflow 用，重复跑安全）
just release-payload   build-runtime + build-apps → release/zips 与 release/tap-payload（tap 载荷）
just merge-tap <dir>   把 release/tap-payload 合并进一个 tap 仓库检出
just site              本地预览官网（src/websites）
```

`just shot` / `just start` 都吃 `dist-apps/<id>/`：改了应用代码先 `just build-apps`。
`just build-apps` 逐个调用 `@fluyt/cli build`；React 应用（main.tsx + main.ts + 可选 backend.ts，依赖 `@fluyt/app-kit`）
构建出 `src/apps/<id>/dist/`（可运行的 Electron 应用目录，`main` 指向 `dist/main.js`），再 stage 到 `dist-apps/<id>/` 并写入投影 `fluyt.json`；
不带 main.tsx 的纯 JS 应用校验后直接 stage（没有运行时 `dependencies` 时剔除 `node_modules`）。
`FLUYT_HOME=<dir>` 可以把整棵树换到别处（验证时用它，别踩使用者的 `~/.fluyt`）。

## 每个区都是一个包，方向不许反

```
src/shared/contract  @fluyt/contract  应用形状的唯一判据：清单字段、id 形状、platforms、路径安全、
                                        sourceAppProblems（从应用 package.json 投影清单）
src/shared/app-kit   @fluyt/app-kit   内部共享的应用侧壳层（私有，非公开 SDK）：React 挂载、系统主题/语言、
                                        设置/对话框/后端进程 IPC 桥与 preload
src/shared/components @fluyt/components 内部共享组件库（Radix + Tailwind）
src/shared/textdecode @fluyt/textdecode 应用共享的文本解码工具
src/cli              @fluyt/cli       build（构建 React 应用并 stage 可安装目录）与 dev
src/runtime          @fluyt/runtime   共享运行时：启动器（读清单 → 数据目录 → 身份 → import 应用 main）；
                                      安装包内嵌 Fluyt Shop 首次安装载荷（Windows 安装器 / Linux .deb 包装器铺进 apps/fluyt-shop）
src/apps/<id>        显式 Electron 项目（package.json 声明 electron / @fluyt/cli / 依赖与 build、start 脚本）
                    纯 JS 应用（fluyt-hello）源码就是可运行目录；React 应用由 @fluyt/cli build 构建到 dist/ 再 stage
                    fluyt-shop 是 tap 客户端（后端在 utilityProcess 里：git 同步 tap、下载校验、装卸/升级/启动）
```

- **判据只有 contract 一份**：构建侧与运行侧、发布脚本与 shop 调用同一批函数（`manifestProblems` /
  `sourceAppProblems` / `isInsideAppPath` / `tapAppsProblems` / `tapRuntimeProblems` / `tapEntryMatchProblems` /
  `compareVersions`），不再"两侧各写一遍、用例钉相等"。
- runtime **不认识任何具体应用**，应用不依赖 runtime；runtime 进程不 import 应用（安装包只把构建好的
  `fluyt-shop` 当作首次安装载荷带上：Windows 安装器 / Linux `/usr/bin/fluyt-shop` 包装器铺进 `apps/fluyt-shop`）。
- contract 与 cli 在 npm 发布线上（`@fluyt/cli` 的 bin 叫 `fluyt`）；runtime 是私有包，不进 npm。
- 版本号的规矩见 [docs/version.md](docs/version.md)：根 `package.json` 与 `src/runtime/package.json` 同步；
  contract 与 cli 两件同步；应用版本各自独立。
- 第三方依赖版本统一写在 `pnpm-workspace.yaml` 的 `catalog`，各包 `package.json` 用 `catalog:` 引用；
  仓内包互相引用用 `workspace:*`（发布包对 `@fluyt/contract` 用 `workspace:^`，`pnpm publish` 会改写）。

## 一个 fluyt 应用长什么样

就是**一个可运行的 Electron 应用目录**（`electron <dir>` 能直接拉起它）：

- `package.json`：`name`（= 应用 id，`^[a-z][a-z0-9-]{0,31}$`）、`productName`（显示名，缺省用 `name`）、
  `version`、`main`（入口，缺省 `index.js`）；生产需要的 `node_modules` 要在目录里。
- `icon.ico`：**可选**，放在应用目录根上就原样复用为 Windows 任务栏与快捷方式图标（多尺寸 16~256，构建期不转换格式）；
  不放也不影响构建、安装和运行。`icon.png` 是 Linux 桌面启动器的可选对应物（如 512×512），同样原样复用。
- 可选的 `fluyt.json`（源目录里）：**只允许 `platforms`**（`windows` / `macos` / `linux`）。
  构建器会把两个来源投影成构建输出根上的完整清单，源目录那份不会原样留进输出里。
- 窗口、主题、语言、导航全由应用自己决定（自己 `new BrowserWindow`、自己画顶栏）。

构建器（`fluyt build`）只做三件事：校验上面的形状、把应用目录复制到 `<out>/<id>/`、在根写入投影后的
`fluyt.json`；先 stage 到 `<out>/.<id>.tmp-*` 再换名（输出目录在应用目录里面时跳过它，避免把旧输出卷进新的）。
没有归档、没有压缩、没有解压。

仓内 React 应用源码目录的 `package.json` 声明 `main: "dist/main.js"` 与 `electron` / `@fluyt/cli` 依赖；
`just build-apps`（`fluyt build`）先构建出 `dist/` 这个可运行 Electron 应用目录，再 stage 到 `dist-apps/<id>/`。
构建完成后在应用目录里 `electron .` 能直接拉起它；纯 JS 的 `fluyt-hello` 不需要构建，源码目录本身就是可运行目录（`fluyt build` 直接把它 stage 到 `dist-apps/fluyt-hello/`）。

## 运行时启动一个已安装应用时做什么

1. 解析 argv：一个应用目录路径，可选 `--shot <png>`，其余参数传给应用；开发模式 `electron src/runtime <app-dir>`
   的前导 runtime 目录段丢弃。
2. 读应用目录根的 `fluyt.json` 并用 contract 校验；平台不匹配就明确报错退出。
3. `app.setName(name)`、`app.setPath('userData', ~/.fluyt/data/<id>)`（应用照常调 `app.getPath('userData')`）。
4. 目录根有 `icon.ico` 就展到 `~/.fluyt/icons/<id>.ico`，Linux 上目录根有 `icon.png` 就展到 `~/.fluyt/icons/<id>.png`
   （没有就跳过，并清掉旧副本）。
5. 用 `browser-window-created` 钩子给每个窗口 `setAppDetails`（AUMID `dev.xyzwp.fluyt.<id>`、relaunch
   命令为 `Fluyt Runtime.exe "<应用目录>"`、有 `icon.ico` 时带上图标），Windows 任务栏因此按应用分组；
   其他平台此处为空操作。
6. 解析应用自己的 `package.json` 的 `main`（同样禁止越出应用目录且必须存在），
   `process.argv` 改成 `[execPath, ...应用参数]`，Windows 设 AUMID、Linux 设 desktop name 为
   `fluyt-<id>.desktop`，然后 `await import(入口)`——之后就是应用自己的
   `whenReady` → `new BrowserWindow(...)`，与标准 Electron 完全一样。

注意：应用运行在 runtime 的 `app` 里，`app.getAppPath()` 指向 runtime；应用定位自己的文件要用 `__dirname`
（或 `import.meta.url`），不要用 `app.getAppPath()`。`--shot <png>` 会在第一个窗口加载完成后延迟 1.5s
截一帧并退出（只给 `just shot` / 验证用）。真机启动没有单实例转发、没有确认闸门。

## 软件源（tap）与 Fluyt Shop

- tap 仓库布局：`apps.json`（数组，条目字段 `id`/`name`/`description?`/`version`/`platforms?`/`icon?`/`url`/`sha256`/`size`）、
  `runtime.json`（`version`/`assets`，`assets` 按平台键 `windows`/`linux` 存 `url`/`sha256`/`size`，至少一个平台）、
  `icons/<id>.ico`；形状判据在 contract 的 `tapRules.ts`（`runtimeAssetFor` 取某平台资产）。
- 应用资产是**构建目录打成的 zip**（跨平台），解压后应用目录就是归档根（含 `fluyt.json` 与 `package.json`）；
  runtime 资产 Windows 是 NSIS 安装器、Linux 是系统级 `.deb`（`fluyt-runtime_<debian-version>_amd64.deb`；
  semver 预发布版本里的 `-` 在 Debian 版本里写成 `~`，如 `0.5.0-rc1` → `0.5.0~rc1`）。`.deb` 里 runtime 在
  `/opt/fluyt`，`/usr/bin/fluyt-runtime` 指向它，`/usr/bin/fluyt-shop` 是首次启动种子包装器，种子在
  `/usr/share/fluyt/fluyt-shop`，系统启动器是 `/usr/share/applications/fluyt-fluyt-shop.desktop`；
  每个用户的 apps/data 仍在 `~/.fluyt`。发布 URL 约定为
  `https://github.com/<repo>/releases/download/<tag>/<file>`，
  tag 为 `app-<id>-v<version>` 与 `runtime-v<version>`（已存在的 release 永不覆盖）。
- shop 后端：`tap:load`（浅克隆/同步 tap 到 `data/fluyt-shop/cache/tap`，失败时保留旧副本并给 warning）、
  `inventory:list`（扫 `apps/*/fluyt.json` 与 `runtime.json` 版本标记）、`app:install`（下载 → 校验
  size/sha256 → staging 解压带 zip-slip 防护 → 校验清单与条目匹配 → 原子换入 `apps/<id>` →
  Windows 快捷方式 + HKCU 卸载项 / Linux `.desktop` 启动器）、`app:uninstall`（删应用目录/快捷方式或
  `.desktop` 启动器/Windows 注册表/`icons/<id>.ico|.png`，保留 `data/<id>`）、
  `app:launch`（detached 起 `runtime/Fluyt Runtime.exe` 或 `/usr/bin/fluyt-runtime` + `"<appDir>"`）、
  `runtime:upgrade`（Windows 下载校验 NSIS 安装器，写 detached PowerShell helper 等 shop 退出 → `/S` 静默安装 →
  重新拉起 shop；Linux 下载校验 `.deb` → 写 detached bash helper 等进程退出 → `pkexec dpkg -i` 安装
  （会弹系统管理员授权，依赖 polkit/pkexec）→ 重新拉起 shop）。
- **自升级**走 detached helper（Windows PowerShell / Linux bash）：等 shop 进程退出后交换 `apps/fluyt-shop`
  并重启；只有 shop 确实从已安装目录启动时才允许。helper 日志在 `data/fluyt-shop/cache/*.log`；staging 在
  `~/.fluyt/staging/`。Linux 的 desktop 启动器写 `~/.local/share/applications` 与桌面目录的
  `fluyt-<id>.desktop`（`Exec` 为 `/usr/bin/fluyt-runtime "<appDir>"`，有 `icon.png` 时作 `Icon`；
  测试可用 `FLUYT_RUNTIME` 覆盖 runtime 路径）。
- Windows 快捷方式与 HKCU 卸载项口径：桌面 + 开始菜单 `.lnk` 指向 `runtime\Fluyt Runtime.exe` 并带
  `"<appDir>"` 参数（有 `icon.ico` 时作图标）；Shop 安装应用时写注册表键
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\fluyt-<id>`。PowerShell 一律把参数写成 JSON
  spec 文件再 `-File`，不做字符串拼接。runtime 安装器的 `customInstall` 只为首次装好的 Shop 建桌面/开始菜单
  快捷方式（不写 Shop 卸载项），`customUnInstall` 删掉它们；`apps/fluyt-shop` 与 `data/` 保留。
- 自升级与 runtime 升级流程需要在真机验证（本机不要替使用者跑安装器 / dpkg / pkexec；验证用临时 `FLUYT_HOME`、
  临时 `HOME` / `XDG_*` 或临时 `USERPROFILE`/`APPDATA`）。

## 出包

- `just build-runtime`：清 `release/` → 构建 `dist-apps/fluyt-shop` 载荷 → 编译 → Windows 走 electron-builder
  `--win nsis`；Linux 走 `electron-builder --linux dir` 再用 `code/make-deb.mjs` 以 `dpkg-deb` 组装 `.deb`
  （不依赖 fpm，落点精确）→ 自检并写 `.sha256`。产物是**共享 runtime + Fluyt Shop 首次安装载荷**：Windows 是
  每用户 NSIS 装到 `~\.fluyt\runtime`，并把随包的 `fluyt-shop` 移到 `~\.fluyt\apps\fluyt-shop`（已有保留）
  后建快捷方式（细节以 `src/runtime/electron-builder.yml` 与 `src/runtime/build/installer.nsh` 为准）；Linux
  是 `release/fluyt-runtime_<debian-version>_amd64.deb`（`/opt/fluyt` + `/usr/bin/fluyt-runtime` 符号链接 +
  `/usr/bin/fluyt-shop` 种子包装器 + `/usr/share/fluyt/fluyt-shop` 种子 + 桌面项与图标；静态资产在
  `src/runtime/build/linux/`，`DEBIAN/control` 与 postinst/postrm 由 `code/make-deb.mjs` 生成）。已装好的
  runtime 资源目录只含 `resources/app.asar`，不含任何应用；Linux 不再有 `~/.fluyt/runtime/` 与 `install.sh`。
- 不再有每应用安装器（CLI 的 `installer` 命令、`release/apps/` 与 workflow 的 Shop bootstrap 安装器都已移除）；
  除首次随 runtime 装好 / 种下的 Shop 外，所有应用都通过 Shop 从 tap 安装。应用卸载只删应用目录与快捷方式/
  启动器，**`~/.fluyt/data/<id>` 保留**。
- `just release-payload`：`build-runtime` + `build-apps` 之后，`code/make-release.mjs runtime-entry` 从
  `release/` 里找到当前平台（或两平台）runtime 产物写 `release/tap-payload/runtime.json`（同版本保留已有平台资产），
  `code/make-release.mjs apps-payload` 为每个 `dist-apps/<id>/` 打 `release/zips/<id>-<version>.zip`（+ `.sha256`），
  并写 `release/tap-payload/apps.json` 与 `icons/`。`just merge-tap <tap-checkout>` 把 payload 合并进 tap 检出
  （`apps.json` 按 id 合并，`runtime.json` 同版本合并 `assets`、不同版本覆盖，icons 复制）——不直接推远端。
- `.github/workflows/release.yml`（手工 `workflow_dispatch`）：Windows + Linux 构建 matrix 先构建
  `fluyt-shop` 载荷再各出 runtime 包并上传 artifact；汇总 job 直接调用仓库脚本（runner 不装 `just`）：
  `code/publish-missing.mjs`（contract → cli，版本已在 npm 就跳过）→ `@fluyt/cli build` 全部应用 +
  `code/make-release.mjs` → 用 `gh` 建 GitHub Release（draft → upload → publish；已存在 tag 跳过；runtime
  资产是 Windows `.exe` + Linux `.deb`，应用资产只有 zip + `.sha256`，不再有 Shop bootstrap 安装器）→ 克隆 tap、
  `code/make-release.mjs merge-tap`、commit push。
  需要仓库 secrets：`NPM_TOKEN`（npm 自动化 token）与 `TAP_PUSH_TOKEN`（对 fluyt-tap 有 contents:write 的
  PAT）。建议在仓库设置里开启 Immutable Releases，锁死已发布资产。
- `just publish-missing` 与 `just publish` 都按 npm registry 发；本地 `.npmrc` 指向私服时不要指望它直接发到
  npmjs，CI 里由 workflow 写 `~/.npmrc` 的 npmjs authToken。

## 本机事实

- Windows 侧 Shell 是 Git Bash + PowerShell 5.1，控制台默认 GBK；bash 双引号里 `$_` 会展开，要写 PowerShell
  就落成 `.ps1` 再 `-File`。Git Bash 的 MSYS 路径转换会破坏 NSIS 的 `/S`，静默安装走 `cmd //c "..."`。
- Linux 侧用 `bash`、`dpkg-deb`（打 `.deb` 用，Debian 自带；构建机需要）；用户侧落点仍在 `~/.fluyt` 与
  `~/.local/share/applications` / 桌面目录；只有 runtime `.deb` 需要一次管理员权限（`/opt/fluyt`、`/usr/bin`、
  `/usr/share`）。Shop 升级 runtime 用 `pkexec`/`dpkg`，依赖 polkit。验证时用临时 `HOME`、`FLUYT_HOME`、
  `XDG_DATA_HOME`、`XDG_DESKTOP_DIR`，别碰使用者的真实目录，也别自己跑真实 dpkg/pkexec。
- Electron / electron-builder 二进制走 npmmirror：机器本地 `.npmrc`（个人配置，不入库）里配了
  `electron_mirror` 与 `electron_builder_binaries_mirror`。registry 不在仓库里写死。
- 图标准则是**存进仓库的文件**，仓里没有转图标脚本；改了源图要自己在外部工具里重出多尺寸 `.ico`。
- 用户侧落点只有一棵树：`~\.fluyt`（Windows 的 `runtime\`、`apps\<id>\`、`data\<id>\`、`icons\`、
  `staging\`、`logs\`、`runtime.json` 版本标记；Linux 的 `apps`/`data`/`icons`/`staging`/`logs`/`runtime.json`
  在同一棵树，runtime 本体在系统 `/opt/fluyt` + `/usr/bin/fluyt-runtime`），真源是
  `src/runtime/main/paths.ts` 的 `fluytHome()`，`FLUYT_HOME` 可换家。
- `src/runtime/out/`、`dist-apps/`、`release/`、`shots/` 都不入库，根目录保持干净。
- 旧官网 `src/websites/` 与 `docs/` 里未改写的旧内容属于 0.4 时代，别拿它当 0.5 的契约。
