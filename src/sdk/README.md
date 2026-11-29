# @airship/sdk

airship 应用面向的那一面：宿主、观感、CSP、工装钩子与测试替身。

写一个 airship 应用，前端代码里只需要这一个包——窗口外壳、主题落地、留白与占位都由宿主接管，你的组件只管画自己的内容。

## 起步

```tsx
// src/main.tsx（整个入口就一行）
import { createAirshipApp } from '@airship/sdk'
import { app } from './app.ts'
import App from './App.tsx'

createAirshipApp({ meta: app, component: App, icon: './icon.png' })
```

组件里拿到的 `api` 就是 runtime 的全部通道，随取随用。桥面上只留界面要用的东西：路径、主题、设置、对话框、后端调用、托盘、通知、日志、窗口。文件与外部程序都不在桥面上——应用要动磁盘或跑这台机器上的程序，走随包自带的后端（Node 侧，数据目录经 `AIRSHIP_DATA_DIR` 交给它），runtime 只负责起停它，不认识任何具体工具。剩下的边界只有身份：一个窗口只认自己那个应用，冒充别的一律拒。

常用导出：`createAirshipApp`、`useTheme`、`Titlebar` / `IconButton` / `Glyph`、`AIRSHIP_CSP`。

## 子入口

- `@airship/sdk/styles.css` —— 宿主样式（CSS 变量这一族是配色的唯一正源）；
- `@airship/sdk/testing` —— `TestAirship` 与 `mountUi`，jsdom 里跑组件用例，不需要真 runtime；
- `@airship/sdk/vite` —— 给 vite 的 CSP 注入插件。

```tsx
import { TestAirship, mountUi } from '@airship/sdk/testing'

const fake = new TestAirship({ id: 'hello' })
const m = await mountUi(<MyApp api={fake.api} />, { fake })
```
