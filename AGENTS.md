# DStatus 前台主题开发规范（给开发主题的 AI Agent 读）

你在开发一套 **DStatus 前台主题**：一整套独立设计的访客前端，接管 DStatus 访客首页、节点详情页，以及可选的网络质量页与服务状态页。布局、组件、交互与审美完全由你和需求决定，官方提供 React 19 + Tailwind CSS v4 + TypeScript 起步模板（SDK 运行时本身框架无关，也可自行接入其他框架或原生 TypeScript）。最终交付一个确定性 zip 包，站长可在 DStatus 后台上传、设置参数、私人预览并一键启用，随时可停用回退官方界面。

本工程对接 **DStatus Theme SDK v1.1（稳定主版本契约 `1.0`，向后兼容）**，主版本周期内只增不删。

**你只需要专注界面设计、交互体验与视觉打磨。** 数据、实时 WebSocket 推送、权限裁剪、单位与进制换算（含 1000/1024）、三网与回程线路、文案格式化、路由与视图过渡、明暗模式、本地偏好、主题设置下发均由 `window.DStatusTheme` 统一提供。如果你发现自己在手写 `fetch('/api/...')`、手建 `WebSocket`、手算字节单位或到期天数，立刻停下来查阅 `docs/SDK.md` 与 `src/dstatus-theme.d.ts`。

## 命令（全部可跨平台直接运行）

```bash
npm install
npm run dev            # 启动开发台（自动探测 127.0.0.1:5555 主控，未连上则启用全边界离线仿真沙箱）
DSTATUS_TARGET=https://demo.vps.mom npm run dev  # 切换连线上 Demo 或自有 DStatus 主控实时联调
npm run types          # 同步最新 SDK v1 类型声明到 src/dstatus-theme.d.ts（加 -- --target <地址> 可连主控拉取）
npm run build          # 类型检查并构建生产产物 dist/
npm run check          # 静态合规体检（清单、settingsSchema、源码安全、构建产物）
npm run check:browser  # 检查本次构建产物，实际页面和视口组合见 -- --json 报告
npm run pack           # 构建 + 静态体检 + 跨平台纯 Node 打包出 out/<id>-<version>.zip
```

- **默认全边界离线沙箱**：`npm run dev` 启动时自动探测 `http://127.0.0.1:5555`（连通即直连本地真主控，未连通则自动回落全边界沙箱），一套默认数据即可同时覆盖 **11 台边界节点 + 空分组**：同款购买 tag、超长多分组名、120 TB 配额（1000 进制）、高负载（含温控/风扇/容器磁盘/同名多挂载盘 distinct `mountId`）、今日到期、未设到期、离线且已过期（含计费价格）、不限量+无 Swap、本地网络未命中归属、纯 IPv6（含合规流媒体 `skipped: { at }`）、以及未配置任何探针目标节点（`targetCount: 0`）；同时包含 `svc-auth` 中断未恢复（`尚未恢复`）与 `svc-worker` 待上报服务状态、三网 24h 走势（含手动指定路由 `manual`）、5 线路网络质量矩阵及本地 `settings.schema.json` 默认配置。
- **整页异常预览**：SDK 与宿主已移除 `?ds_mock` 机械多场景开关；仅在离线沙箱悬浮 **`DS 开发`** 面板「整页异常预览」栏（或自动化测试参数 `?__sandbox_fault=<fault>`）提供 4 类物理互斥整页异常：`empty`（全站无节点/目标/服务）、`disconnect`（断连保旧数据）、`error`（服务端 500 报错重试）、`denied`（访客无权限）。
- **真机与后台验收**：在「插件 → 已安装 → 主题」上传 `out/<id>-<version>.zip`。新主题可先调「设置」并点「预览」。若同 ID 主题已启用，替换后访客会直接看到更新。只想试用时用独立 ID 打包。加 `?ds_theme=off` 可对照官方界面。

## 必须遵守的 10 条硬规则（不满足会被体检或宿主拦截）

1. **`manifest.json` 声明 `theme.sdk: 1`**：`format: 1`、`type: "theme"`、`theme.schema: 2`、`theme.sdk: 1`、`theme.targets.web`（如 `">=2.26.12.009"`）、`theme.entry: "dist/index.html"`。自定义 `id` 不得使用 `default` 或 `dstatus-` 前缀。
2. **保留宿主注入点**：`index.html` 的 `<head>` 中必须保留 `<!--ds:inject-->`，且保留 `</body>`。构建产物中不得残留开发标记（`dstatus-theme-dev`、`/_theme-sdk/`、`ds-bootstrap`）。
3. **相对资源路径**：`vite.config.ts` 保持 `base: "./"`，禁止在 `dist/index.html` 中输出 `/assets/...` 绝对路径（正式部署在 `/_t/<id>/<digest>/` 下会 404）。站内跳转地址统一由 `DStatusTheme.router.href(...)` 生成。
4. **严禁绕过 SDK**：所有数据与实时连接只通过 `window.DStatusTheme` 读取，禁止直接 `fetch('/api/...')`、`fetch('/stats/...')`、`new WebSocket(...)`，禁止 `eval` / `new Function` 及第三方埋点统计脚本。
5. **前向兼容页面与能力探测**：在 `manifest.json` 的 `theme.pages` 声明接管页面（`home`、`node`、`network-quality`、`service-status`，严禁用内部名 `stat`），运行期以 `DStatusTheme.config.pages` 为准注册渲染器；可选新特性先用 `DStatusTheme.hasCapability("...")` 探测后再启用。
6. **首屏生命周期与 10 秒守护**：入口先 `await DStatusTheme.init()`，首屏画完后立即调用一次 `DStatusTheme.ready()`。10 秒内未调用 `ready()` 或就绪前抛出未捕获异常，宿主会自动把访客回退到官方页面。
7. **品牌合规**：当 `config.branding.showDStatusLink` 为 `true` 时，页面可见区域（通常为页脚）必须展示指向 `config.branding.href` 的 DStatus 链接。
8. **遵守「站点业务归主控，视觉外观归主题」两层分离原则与自检零警告**：
   - **第一层：站点业务与身份（所有主题必须遵循）**：站点名称与 Logo（`config.site`）、前台导航入口与顺序（`config.navigation`）、页脚文字链接与品牌合规（`config.footer` / `config.branding.showDStatusLink`）、节点详情页签显隐（`config.nodePage.tabs`）、首页区块与字段开关（`config.home`）、访客权限门禁（各仓 `availability`）、服务状态独立单页模式（`router.route.get().layout === "standalone"`），以及跨主题共享的 3 态默认明暗（`colorMode`：`light` / `dark` / `system`）。
   - **第二层：主题专属视觉外观（每套主题自给自足，禁止耦合官方外观体系）**：每套主题自行决定色彩体系、字体排版、卡片材质与动效，并通过自身 `settings.schema.json`（`config.themeSettings`）向站长开放可视化外观设置。**不要把官方「个性化」里的配色包、日夜底色、壁纸、毛玻璃或自定义 CSS 菜单搬进自定义主题**（`ds.appearance` 仅作为 SDK v1 向后兼容的只读参考保留，不要求接入）。交付前必须通过 `npm run check:browser` 且控制台零 `[DStatus 主题自检]` 警告。
9. **主题自定义设置仅限公开外观配置**：若提供 `settings.schema.json`（在 `manifest.json` 的 `theme.settingsSchema` 声明），通过 `config.themeSettings` 读取。该配置会公开下发给所有访客，**严禁在其中设计或保存密钥、Token、密码或私密凭据**。支持 JSON Schema 子集及 `"format": "color"`（十六进制 `#RGB` / `#RRGGBB`）。
10. **包体积与文件规范**：zip ≤ 50 MiB，单文件 ≤ 8 MiB，文件总数 ≤ 5000，禁止软链接、隐藏文件（`.` 开头）及外部 `http://` 资源。

## 商业级视觉与工程标准

- **零布局抖动（CLS）**：实时网速、CPU、延迟每秒都在变化，所有数值单元格使用 `format.*` 返回的 `placeholder` 撑开固定最小宽度并启用 `tabular-nums`，进度条只改 `transform: scaleX()`。
- **多盘与流量口径准确**：首页硬盘进度优先取 `node.fullestDisk.percent`（多盘时容量与百分比同取 `fullestDisk`）；节点流量格式化统一传 `ds.format.bytes(val, traffic.unitBase)`；不限量流量（`unlimited: true`）不画进度条。
- **全状态与双模式完整**：浅色/深色（`[data-color-mode="dark"]`）均清晰克制；桌面（1440px）与手机（390px）均无横向溢出；加载、空态、失败（带重试）、断线保旧数据、无权（`availability !== "ok"`）都有明确样式。
- **形成独立审美辨识度**：不照搬官方界面布局与配色，围绕明确的使用场景与信息层次做商业级克制设计。

## 推荐阅读顺序

1. 当前模板的 `src/` 代码：官方 React 模板已完整覆盖主控全部访客公开能力（2D/3D 地图、资产实时条、三网 24h 柱图、全 3 详情页签、网络质量回看/对比/侧滑抽屉、服务状态 168h 与曲线、3 态明暗切换 `ds.colorMode` 与主题自定设置 `settings.schema.json`），可直接基于其二次开发。
2. `docs/SDK.md` 与 `src/dstatus-theme.d.ts`：SDK v1 完整契约与字段注释。
3. `docs/配方.md`：高频场景最短可靠代码片段。
4. `docs/官方功能清单.md`：站长设置三档边界与游客能力映射。
5. `docs/审核标准.md` 与 `docs/投稿.md`：准备提交到 DStatus 官方主题市场前必读。

开发过程中发现文档不清或 SDK 能力建议，可顺手记入 `FEEDBACK.md`。
