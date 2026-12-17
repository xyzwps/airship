# airship · 给代理的说明

airship（0.5 模型）是一个**共享 Electron 运行时**加一套**打包工具**：

- 用户用自己习惯的 Electron 手脚架写标准 Electron 应用（自己的 main / preload / 渲染页 / 窗口外观），
  **不需要 airship SDK，也不需要改应用代码**；同一个应用目录既能直接 `electron <dir>` 跑，也能打成 airship 包。
- `airship pack` 把一个**可运行的 Electron 应用目录**打成一个 `<id>.airship` 包（zip 归档，根上多一份
  `airship.json` 清单）。
- 装一次 runtime（也是 Electron），双击应用快捷方式时由它加载对应的包：校验包、把 `userData`
  指到每个应用自己的数据目录、解包、补上 Windows 任务栏身份，然后把应用自己的 main 入口 import 进来。
- 没有 SDK、没有桥、没有宿主 DOM、没有 preload 注入、没有单实例转发；一个包一次启动，一个应用一棵进程树。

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
just build-apps        打 src/apps/* 为 dist-apps/<id>.airship
just compile           编译 runtime（src/runtime/out/main/index.js，只有 main 一个目标）
just dev <app>         以开发模式跑应用（Vite dev server + Electron；app 是 src/apps/airship-<app>）
just start <id>        用 runtime 跑 dist-apps/<id>.airship（最接近装好后的形态）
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
just site              本地预览旧官网（src/websites，**尚未按 0.5 改写**）
```

`just shot` / `just start` 都吃 `dist-apps/`：改了应用代码先 `just build-apps`。
`just build-apps` 逐个调用 `@airship/cli build`；React 应用（main.tsx + main.ts + 可选 backend.ts，依赖 `@airship/app-kit`）
构建出 `src/apps/<id>/dist/`（可运行的 Electron 应用目录，`main` 指向 `dist/main.js`）后再打成包；不带 main.tsx 的纯 JS 应用原样打包（没有运行时 `dependencies` 时先剔除 `node_modules` 复制到 `dist/` 再打包）。
`AIRSHIP_HOME=<dir>` 可以把整棵树换到别处（验证时用它，别踩使用者的 `~/.airship`）。

## 每个区都是一个包，方向不许反

```
src/shared/contract  @airship/contract  包形状的唯一判据：清单字段、id 形状、platforms、路径安全、
                                        sourceAppProblems（从应用 package.json 投影清单）
src/shared/app-kit   @airship/app-kit   内部共享的应用侧壳层（私有，非公开 SDK）：React 挂载、系统主题/语言、
                                        设置/对话框/后端进程 IPC 桥与 preload
src/shared/components @airship/components 内部共享组件库（Radix + Tailwind）
src/shared/textdecode @airship/textdecode 应用共享的文本解码工具
src/cli              @airship/cli       pack（打 .airship 包）、build（构建 React 应用并打包）与 installer（裹每用户 NSIS 安装器）
src/runtime          @airship/runtime   共享运行时：启动器（校验 → 解包 → 身份 → import 应用 main）
src/apps/<id>        显式 Electron 项目（package.json 声明 electron / @airship/cli / 依赖与 build、start 脚本）
                    纯 JS 应用（airship-hello）源码就是可运行目录；React 应用由 @airship/cli build 构建到 dist/ 再打包
```

- **判据只有 contract 一份**：打包侧与运行侧调用同一批函数（`manifestProblems` / `sourceAppProblems` /
  `isInsidePackagePath`），不再"两侧各写一遍、用例钉相等"。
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
- `icon.ico`：**可选**，放在应用目录根上就原样复用为任务栏与快捷方式图标（多尺寸 16~256，产包期不转换格式）；
  不放也不影响打包和运行。
- 可选的 `airship.json`（源目录里）：**只允许 `platforms`**（`windows` / `macos` / `linux`）。
  打包器会把它投影成包根上的完整清单，源目录那份不会原样留进包里。
- 窗口、主题、语言、导航全由应用自己决定（自己 `new BrowserWindow`、自己画顶栏）。

打包器只做四件事：校验上面的形状、把应用目录平铺成 zip 条目、在包根写入投影后的 `airship.json`、
原子地写 `<out>/<id>.airship`（输出目录在应用目录里面时跳过它，避免把旧包卷进新包）。

仓内 React 应用源码目录的 `package.json` 声明 `main: "dist/main.js"` 与 `electron` / `@airship/cli` 依赖；
`just build-apps`（`airship build`）先构建出 `dist/` 这个可运行 Electron 应用目录，再调用 `packApp` 打包。
构建完成后在应用目录里 `electron .` 能直接拉起它；纯 JS 的 `airship-hello` 不需要构建，源码目录本身就是可运行目录（产包时 `airship build` 会产出不含 `node_modules` 的 `dist/` 再打包）。

## 运行时启动一个包时做什么

1. 读包根的 `airship.json` 并用 contract 校验；平台不匹配就明确报错退出。
2. `app.setName(name)`、`app.setPath('userData', ~/.airship/data/<id>)`（应用照常调 `app.getPath('userData')`）。
3. 把包解到 `~/.airship/apps/<id>/app`（按 `size + mtimeMs + id + version` 戳复用；先解到临时目录再换名；
   每个条目路径都过 `isInsidePackagePath`，逃逸条目拒绝且不落盘）。
4. 包根有 `icon.ico` 就展到 `~/.airship/icons/<id>.ico`（没有就跳过，并清掉旧副本）。
5. 用 `browser-window-created` 钩子给每个窗口 `setAppDetails`（AUMID `dev.xyzwp.airship.<id>`、relaunch
   命令、有 `icon.ico` 时带上图标），Windows 任务栏因此按应用分组；其他平台此处为空操作。
6. 解析应用自己的 `package.json` 的 `main`（同样禁止越出应用目录且必须存在），
   `process.argv` 改成 `[execPath, ...应用参数]`，然后 `await import(入口)`——之后就是应用自己的
   `whenReady` → `new BrowserWindow(...)`，与标准 Electron 完全一样。

注意：应用运行在 runtime 的 `app` 里，`app.getAppPath()` 指向 runtime；应用定位自己的文件要用 `__dirname`
（或 `import.meta.url`），不要用 `app.getAppPath()`。`--shot <png>` 会在第一个窗口加载完成后延迟 1.5s
截一帧并退出（只给 `just shot` / 验证用）。真机启动没有单实例转发、没有确认闸门。

## 出包

- `just build-runtime`：清 `release/` → 编译 → electron-builder NSIS → 自检并写 `.sha256`。安装包是**纯
  runtime**，每用户安装到 `~\.airship\runtime`（细节仍以 `src/runtime/electron-builder.yml` 与
  `src/runtime/build/installer.nsh` 为准），无快捷方式，只留控制面板卸载项。
- `just app-installer <id>` / `just installers`：先产包，再裹每用户安装器到 `release/apps/`，
  落 `~\.airship\apps\<id>\`（包 + 快捷方式指向 runtime `Airship Runtime.exe "<archive>"` + `icon.ico`）。
  需要 machine 上有 electron-builder 缓存的 makensis（第一次先跑过 `just build-runtime`）。
- 应用卸载只删应用目录与快捷方式，**`~\.airship\data\<id>` 保留**。

## 本机事实

- Shell 是 Git Bash + PowerShell 5.1，控制台默认 GBK；bash 双引号里 `$_` 会展开，要写 PowerShell 就落成
  `.ps1` 再 `-File`。Git Bash 的 MSYS 路径转换会破坏 NSIS 的 `/S`，静默安装走 `cmd //c "..."`。
- Electron / electron-builder 二进制走 npmmirror：机器本地 `.npmrc`（个人配置，不入库）里配了
  `electron_mirror` 与 `electron_builder_binaries_mirror`。registry 不在仓库里写死。
- 图标准则是**存进仓库的文件**，仓里没有转图标脚本；改了源图要自己在外部工具里重出多尺寸 `.ico`。
- 落点只有一棵树：`~\.airship`（`runtime\`、`apps\<id>\`、`data\<id>\`、`icons\`、`logs\`），真源是
  `src/runtime/main/paths.ts` 的 `airshipHome()`，`AIRSHIP_HOME` 可换家。
- `src/runtime/out/`、`dist-apps/`、`release/`、`shots/` 都不入库，根目录保持干净。
- 旧官网 `src/websites/` 与 `docs/` 里未改写的旧内容属于 0.4 时代，别拿它当 0.5 的契约。
