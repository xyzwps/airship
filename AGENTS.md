# airship · 给代理的说明

airship（0.5 模型）是一个**共享 Electron 运行时**加一套**构建工具**：

- 用户用自己习惯的 Electron 手脚架写标准 Electron 应用（自己的 main / preload / 渲染页 / 窗口外观），
  **不需要 airship SDK，也不需要改应用代码**；同一个应用目录既能直接 `electron <dir>` 跑，也能构建出 airship 可安装目录并打成安装器。
- `airship build` 把一个**可运行的 Electron 应用目录**校验后原样 stage 到 `<out>/<id>/`，在根上多写一份
  投影的 `airship.json` 清单。没有 `.airship` 归档包，也没有运行期解压。
- `airship installer` 把这份应用目录裹成每用户安装器，安装时把目录原样铺进 `~/.airship/apps/<id>/`。
- 装一次 runtime（也是 Electron），双击应用快捷方式时由它从已安装的应用目录加载：校验清单、把 `userData`
  指到每个应用自己的数据目录、补上 Windows 任务栏身份，然后把应用自己的 main 入口 import 进来。
- 没有 SDK、没有桥、没有宿主 DOM、没有 preload 注入、没有单实例转发；一个应用一次启动，一个应用一棵进程树。
- **软件源是一个 git 仓库（tap）**：`apps.json`（应用数组）+ `runtime.json` + `icons/`，默认
  `git@github.com:xyzwps/airship-tap.git`（可换成任意镜像 git 地址）。**Airship Shop**（`src/apps/airship-shop`）
  读 tap，负责安装 / 升级 / 卸载 / 启动应用、自升级与 runtime 升级；发布工具生成 tap 条目，GitHub Actions
  负责出包、发 npm、建 Release 并更新 tap。

这里只写"不照做就会做错"的事；架构理由见 [docs/architecture.md](docs/architecture.md)。

## 动手之前

1. **仓库级命令只走 justfile**。根 `package.json` 没有 `scripts`，别再往回加；`just` 不带参数列出全部配方。
   各 `src/apps/<id>/package.json` 是标准 Electron 项目，可以带自己的 `build` / `start` 脚本。
2. **删旧就删干净**：这是 0.5 的 clean-break 分支（`0.5.0-snapshot`），不保留兼容垫片、不再维护旧 SDK 时代的
   规格册 / 用例编号 / 应用清单。
3. 工作树里可能有别人正在改的东西。不是你这轮改的文件别动。
4. 系统级动作（装/卸、删 `~\.airship` 下的数据、重启 explorer 等）**只给命令让使用者执行**，别自己跑。

## 命令

```
just build-libs        编 @airship/contract 到 dist/（读契约的配方都先走这条）
just build-apps        构建 src/apps/* 到 dist-apps/<id>/（含投影 airship.json 的可安装目录）
just compile           编译 runtime（src/runtime/out/main/index.js，只有 main 一个目标）
just dev <app>         以开发模式跑应用（Vite dev server + Electron；app 是 src/apps/airship-<app>）
just start <id>        用 runtime 跑 dist-apps/<id>/（最接近装好后的形态）
just shot [id]         用 runtime 的 --shot 截一帧到 shots/<id>.png
just test              单测（vitest）
just typecheck         类型检查（tsconfig.node.json）
just check             typecheck + test
just build-runtime     打 runtime 安装包（NSIS，输出 release/）并自检
just app-installer id  打那一个应用的每用户安装器（release/apps/）
just installers        全部应用的安装器
just build             clean → build-runtime → installers
just verify-installer  出包自检
just publish           contract → cli 依次发 npm（先 build-libs）
just publish-missing   只把 npm 上还没有的版本推上去（发布 workflow 用，重复跑安全）
just release-payload   build-runtime + build-apps → release/zips 与 release/tap-payload（tap 载荷）
just merge-tap <dir>   把 release/tap-payload 合并进一个 tap 仓库检出
just site              本地预览官网（src/websites）
```

`just shot` / `just start` 都吃 `dist-apps/<id>/`：改了应用代码先 `just build-apps`。
`just build-apps` 逐个调用 `@airship/cli build`；React 应用（main.tsx + main.ts + 可选 backend.ts，依赖 `@airship/app-kit`）
构建出 `src/apps/<id>/dist/`（可运行的 Electron 应用目录，`main` 指向 `dist/main.js`），再 stage 到 `dist-apps/<id>/` 并写入投影 `airship.json`；
不带 main.tsx 的纯 JS 应用校验后直接 stage（没有运行时 `dependencies` 时剔除 `node_modules`）。
`AIRSHIP_HOME=<dir>` 可以把整棵树换到别处（验证时用它，别踩使用者的 `~/.airship`）。

## 每个区都是一个包，方向不许反

```
src/shared/contract  @airship/contract  应用形状的唯一判据：清单字段、id 形状、platforms、路径安全、
                                        sourceAppProblems（从应用 package.json 投影清单）
src/shared/app-kit   @airship/app-kit   内部共享的应用侧壳层（私有，非公开 SDK）：React 挂载、系统主题/语言、
                                        设置/对话框/后端进程 IPC 桥与 preload
src/shared/components @airship/components 内部共享组件库（Radix + Tailwind）
src/shared/textdecode @airship/textdecode 应用共享的文本解码工具
src/cli              @airship/cli       build（构建 React 应用并 stage 可安装目录）、dev 与 installer（裹每用户 NSIS 安装器）
src/runtime          @airship/runtime   共享运行时：启动器（读清单 → 数据目录 → 身份 → import 应用 main）
src/apps/<id>        显式 Electron 项目（package.json 声明 electron / @airship/cli / 依赖与 build、start 脚本）
                    纯 JS 应用（airship-hello）源码就是可运行目录；React 应用由 @airship/cli build 构建到 dist/ 再 stage
                    airship-shop 是 tap 客户端（后端在 utilityProcess 里：git 同步 tap、下载校验、装卸/升级/启动）
```

- **判据只有 contract 一份**：构建侧与运行侧、发布脚本与 shop 调用同一批函数（`manifestProblems` /
  `sourceAppProblems` / `isInsideAppPath` / `tapAppsProblems` / `tapRuntimeProblems` / `tapEntryMatchProblems` /
  `compareVersions`），不再"两侧各写一遍、用例钉相等"。
- runtime **不认识任何具体应用**，应用不依赖 runtime；runtime 不 import 应用。
- contract 与 cli 在 npm 发布线上（`@airship/cli` 的 bin 叫 `airship`）；runtime 是私有包，不进 npm。
- 版本号的规矩见 [docs/version.md](docs/version.md)：根 `package.json` 与 `src/runtime/package.json` 同步；
  contract 与 cli 两件同步；应用版本各自独立。
- 第三方依赖版本统一写在 `pnpm-workspace.yaml` 的 `catalog`，各包 `package.json` 用 `catalog:` 引用；
  仓内包互相引用用 `workspace:*`（发布包对 `@airship/contract` 用 `workspace:^`，`pnpm publish` 会改写）。

## 一个 airship 应用长什么样

就是**一个可运行的 Electron 应用目录**（`electron <dir>` 能直接拉起它）：

- `package.json`：`name`（= 应用 id，`^[a-z][a-z0-9-]{0,31}$`）、`productName`（显示名，缺省用 `name`）、
  `version`、`main`（入口，缺省 `index.js`）；生产需要的 `node_modules` 要在目录里。
- `icon.ico`：**可选**，放在应用目录根上就原样复用为任务栏与快捷方式图标（多尺寸 16~256，构建期不转换格式）；
  不放也不影响构建、安装和运行。
- 可选的 `airship.json`（源目录里）：**只允许 `platforms`**（`windows` / `macos` / `linux`）。
  构建器会把两个来源投影成构建输出根上的完整清单，源目录那份不会原样留进输出里。
- 窗口、主题、语言、导航全由应用自己决定（自己 `new BrowserWindow`、自己画顶栏）。

构建器（`airship build`）只做三件事：校验上面的形状、把应用目录复制到 `<out>/<id>/`、在根写入投影后的
`airship.json`；先 stage 到 `<out>/.<id>.tmp-*` 再换名（输出目录在应用目录里面时跳过它，避免把旧输出卷进新的）。
没有归档、没有压缩、没有解压。

仓内 React 应用源码目录的 `package.json` 声明 `main: "dist/main.js"` 与 `electron` / `@airship/cli` 依赖；
`just build-apps`（`airship build`）先构建出 `dist/` 这个可运行 Electron 应用目录，再 stage 到 `dist-apps/<id>/`。
构建完成后在应用目录里 `electron .` 能直接拉起它；纯 JS 的 `airship-hello` 不需要构建，源码目录本身就是可运行目录（`airship build` 直接把它 stage 到 `dist-apps/airship-hello/`）。

## 运行时启动一个已安装应用时做什么

1. 解析 argv：一个应用目录路径，可选 `--shot <png>`，其余参数传给应用；开发模式 `electron src/runtime <app-dir>`
   的前导 runtime 目录段丢弃。
2. 读应用目录根的 `airship.json` 并用 contract 校验；平台不匹配就明确报错退出。
3. `app.setName(name)`、`app.setPath('userData', ~/.airship/data/<id>)`（应用照常调 `app.getPath('userData')`）。
4. 目录根有 `icon.ico` 就展到 `~/.airship/icons/<id>.ico`（没有就跳过，并清掉旧副本）。
5. 用 `browser-window-created` 钩子给每个窗口 `setAppDetails`（AUMID `dev.xyzwp.airship.<id>`、relaunch
   命令为 `Airship Runtime.exe "<应用目录>"`、有 `icon.ico` 时带上图标），Windows 任务栏因此按应用分组；
   其他平台此处为空操作。
6. 解析应用自己的 `package.json` 的 `main`（同样禁止越出应用目录且必须存在），
   `process.argv` 改成 `[execPath, ...应用参数]`，然后 `await import(入口)`——之后就是应用自己的
   `whenReady` → `new BrowserWindow(...)`，与标准 Electron 完全一样。

注意：应用运行在 runtime 的 `app` 里，`app.getAppPath()` 指向 runtime；应用定位自己的文件要用 `__dirname`
（或 `import.meta.url`），不要用 `app.getAppPath()`。`--shot <png>` 会在第一个窗口加载完成后延迟 1.5s
截一帧并退出（只给 `just shot` / 验证用）。真机启动没有单实例转发、没有确认闸门。

## 软件源（tap）与 Airship Shop

- tap 仓库布局：`apps.json`（数组，条目字段 `id`/`name`/`description?`/`version`/`platforms?`/`icon?`/`url`/`sha256`/`size`）、
  `runtime.json`（`version`/`url`/`sha256`/`size`）、`icons/<id>.ico`；形状判据在 contract 的 `tapRules.ts`。
- 应用资产是**构建目录打成的 zip**，解压后应用目录就是归档根（含 `airship.json` 与 `package.json`）；
  runtime 资产是 NSIS 安装器。发布 URL 约定为 `https://github.com/<repo>/releases/download/<tag>/<file>`，
  tag 为 `app-<id>-v<version>` 与 `runtime-v<version>`（已存在的 release 永不覆盖）。
- shop 后端：`tap:load`（浅克隆/同步 tap 到 `data/airship-shop/cache/tap`，失败时保留旧副本并给 warning）、
  `inventory:list`（扫 `apps/*/airship.json` 与 `runtime.json` 版本标记）、`app:install`（下载 → 校验
  size/sha256 → staging 解压带 zip-slip 防护 → 校验清单与条目匹配 → 原子换入 `apps/<id>` → 快捷方式 +
  HKCU 卸载项）、`app:uninstall`（删应用目录/快捷方式/注册表/`icons/<id>.ico`，保留 `data/<id>`）、
  `app:launch`（detached 起 `runtime/Airship Runtime.exe "<appDir>"`）、`runtime:upgrade`（下载校验安装器，
  写 detached PowerShell helper：等 shop 进程退出 → `/S` 静默安装 → 重新拉起 shop）。
- **自升级**走 detached PowerShell helper：等 shop 进程退出后交换 `apps/airship-shop` 并重启；只有 shop 确实从
  已安装目录启动时才允许。helper 日志在 `data/airship-shop/cache/*.log`；staging 在 `~\.airship\staging\`。
- 快捷方式与 HKCU 卸载项口径与 CLI 的 NSIS 应用安装器一致：桌面 + 开始菜单 `.lnk` 指向
  `runtime\Airship Runtime.exe` 并带 `"<appDir>"` 参数（有 `icon.ico` 时作图标），注册表键
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\airship-<id>`。PowerShell 一律把参数写成 JSON
  spec 文件再 `-File`，不做字符串拼接。
- 自升级与 runtime 升级的静默安装流程需要在真机验证（本机不要替使用者跑安装器；验证用临时 `AIRSHIP_HOME`
  与临时 `USERPROFILE`/`APPDATA`）。

## 出包

- `just build-runtime`：清 `release/` → 编译 → electron-builder NSIS → 自检并写 `.sha256`。安装包是**纯
  runtime**，每用户安装到 `~\.airship\runtime`（细节仍以 `src/runtime/electron-builder.yml` 与
  `src/runtime/build/installer.nsh` 为准），无快捷方式，只留控制面板卸载项。
- `just app-installer <id>` / `just installers`：先构建应用目录，再裹每用户安装器到 `release/apps/`，
  把 `dist-apps/<id>/` 原样铺进 `~\.airship\apps\<id>\`（快捷方式指向 runtime
  `Airship Runtime.exe "<安装目录>"`，有 `icon.ico` 时带上）。
  需要 machine 上有 electron-builder 缓存的 makensis（第一次先跑过 `just build-runtime`）。
- 应用卸载只删应用目录与快捷方式，**`~\.airship\data\<id>` 保留**。
- `just release-payload`：`build-runtime` + `build-apps` 之后，`code/make-release.mjs runtime-entry` 写
  `release/tap-payload/runtime.json`，`code/make-release.mjs apps-payload` 为每个 `dist-apps/<id>/` 打
  `release/zips/<id>-<version>.zip`（+ `.sha256`），并写 `release/tap-payload/apps.json` 与 `icons/`。
  `just merge-tap <tap-checkout>` 把 payload 合并进 tap 检出（`apps.json` 按 id 合并，`runtime.json` 覆盖，
  icons 复制）——不直接推远端。
- `.github/workflows/release.yml`（手工 `workflow_dispatch`）：直接调用仓库脚本与二进制（runner 不装
  `just`，`just` 只是本地开发便利入口）：`code/build-libs.mjs` + `code/publish-missing.mjs`（contract → cli，
  版本已在 npm 就跳过）→ `electron-vite` + `electron-builder` + `code/verify-installer.mjs` → `@airship/cli build`
  全部应用 + `code/make-release.mjs` → `code/make-app-installer.mjs airship-shop` → 用 `gh` 建 GitHub Release
  （draft → upload → publish；已存在 tag 跳过）→ 克隆 tap、`code/make-release.mjs merge-tap`、commit push。
  需要仓库 secrets：`NPM_TOKEN`（npm 自动化 token）与 `TAP_PUSH_TOKEN`（对 airship-tap 有 contents:write 的
  PAT）。建议在仓库设置里开启 Immutable Releases，锁死已发布资产。
- `just publish-missing` 与 `just publish` 都按 npm registry 发；本地 `.npmrc` 指向私服时不要指望它直接发到
  npmjs，CI 里由 workflow 写 `~/.npmrc` 的 npmjs authToken。

## 本机事实

- Shell 是 Git Bash + PowerShell 5.1，控制台默认 GBK；bash 双引号里 `$_` 会展开，要写 PowerShell 就落成
  `.ps1` 再 `-File`。Git Bash 的 MSYS 路径转换会破坏 NSIS 的 `/S`，静默安装走 `cmd //c "..."`。
- Electron / electron-builder 二进制走 npmmirror：机器本地 `.npmrc`（个人配置，不入库）里配了
  `electron_mirror` 与 `electron_builder_binaries_mirror`。registry 不在仓库里写死。
- 图标准则是**存进仓库的文件**，仓里没有转图标脚本；改了源图要自己在外部工具里重出多尺寸 `.ico`。
- 落点只有一棵树：`~\.airship`（`runtime\`、`apps\<id>\`、`data\<id>\`、`icons\`、`staging\`、`logs\`、
  `runtime.json` 版本标记），真源是 `src/runtime/main/paths.ts` 的 `airshipHome()`，`AIRSHIP_HOME` 可换家。
- `src/runtime/out/`、`dist-apps/`、`release/`、`shots/` 都不入库，根目录保持干净。
- 旧官网 `src/websites/` 与 `docs/` 里未改写的旧内容属于 0.4 时代，别拿它当 0.5 的契约。
