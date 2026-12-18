# DStatusTheme SDK v1 使用指南（当前 `1.1.0` · 稳定契约 `1.0`）

> 本契约遵循长期语义化版本承诺：整个 v1.x 周期内**只增不删**，所有已冻结接口、字段与能力键长期向后兼容。新特性通过 `DStatusTheme.hasCapability(...)` 做前向探测；若未来引入不兼容的 v2，宿主将同步保留 `/_theme-sdk/v1.js` 并行服务至少 3 个正式主控版本且不少于 3 个月。

硬盘进度和排序取 `node.fullestDisk.percent`，盘名取 `mount`。和百分比写在一起的容量要说同一块盘：`node.fullestDisk.total` 与 `node.disk.total` 不同时（不止一块盘）用 `fullestDisk.used / total`，整机合计 `node.disk` 放提示里；相同或旧主控没给时直接用 `node.disk`。

这份是**怎么用**；每个方法、字段的精确类型与单位以 `src/dstatus-theme.d.ts` 为准（编辑器里悬停就有中文说明），这里不重复。常见任务的最短写法看 `docs/配方.md`，官方有哪些游客功能看 `docs/官方功能清单.md`。

运行时由主控注入，主题里直接用 `window.DStatusTheme`。数据**按当前访问者身份**给：游客看到游客能看的那一份（站长设成对游客隐藏的节点、字段不会出现），站长登录后看到更完整的同一份数据（多出隐藏节点、对游客关闭的字段）；登录由官方页面处理，主题不用对接，`config.viewer.signedIn` 只告诉你是否已登录（可用来显示「进入后台」入口）。没有权限的资源会明说 `denied`，不会给空数据冒充。两种身份数据结构相同，主题按 `denied` 处理即可。终端、管理等后台功能不经 SDK。

## 一、入口与生命周期

```ts
const ds = window.DStatusTheme;
await ds.init();            // 第一行：兑现后所有同步读取（config、format…）才可用
// …同步读首帧数据、画界面…
ds.ready();                 // 首屏画完调用一次（多次调用只记第一次）
```

- **`init()` 之前只有 `version / contract / capabilities / hasCapability`、`init`、`colorMode`、`storage`、`dom`、`sparkline`、`ready / readyAt` 可用**；读 `ds.format`、`ds.config` 等其余成员会抛 `Error("请先 await DStatusTheme.init()")`（有消息、有堆栈），别在模块顶层读；用 `let fm; await ds.init(); fm = ds.format;`。拒绝的 Promise 也是 `Error`（带 `code`、`message`）。
- 主控出页时已内联启动配置与首屏数据，`init()` 立即兑现；`subscribe` 的第一次回调是同步的，所以第一帧就是有数据的，不用等网络。
- 页面接管：`ds.config.pages` 是站点最终允许主题接管的页面（`home` 首页、`node` 节点详情、`network-quality` 网络质量、`service-status` 服务状态与单服务详情），来自 `manifest.json` 的 `theme.pages` 与当前宿主支持页面的交集。**只给 `config.pages` 里有的页面注册渲染器**，其余地址（未声明的页面、`/admin`、登录…）整页跳转，那里是官方页面。
- **开发时**主控不出页，`dstatus/theme-vite` 插件会模仿主控注入 `<script id="ds-theme">`（含 manifest 声明的 `sdk` 与 `pages`）、开发标记 `<meta name="dstatus-theme-dev">` 与 `/_theme-sdk/v1.js`。启动时自动探测本机 `127.0.0.1:5555` 主控，连通即无缝直连；未连通则启用 11 节点全边界离线仿真沙箱（实时 WS 推送、四页全边界数据与本地 `settings.schema.json`）；显式传入 `DSTATUS_TARGET=https://...` 时则代理到目标主控并原样内联 `ds-bootstrap`、`ds-snapshot`、`ds-page-data`。
- **整页异常预览**：SDK 与正式宿主不再保留 `?ds_mock` 机械多场景层；除离线与高负载等常规边界已直接铺在默认全边界节点中，悬浮 **`DS 开发`** 面板另提供 4 类仅限沙箱的物理互斥整页异常（`empty` / `disconnect` / `error` / `denied`，见第七节）。
- **能力探测与长期兼容**：`ds.version` 是 SDK 实际语义化版本（当前 `"1.1.0"`），`ds.contract` 为 `"1.0"`。在调用可选或未来新增能力前，先用 `ds.hasCapability("theme-settings")` 等做运行期探测（`init()` 前即可调用），实现一套主题同时兼容新旧主控。

## 二、Store 与 Resource

**Store**：`get()` 取当前值，`subscribe(fn)` 订阅，返回取消函数。
- **第一次回调在 `subscribe` 返回前同步发生**，之后只在值变化时通知；值没变时 `get()` 返回同一个引用。
- 取消函数是幂等的；回调第二个参数也是取消函数，可在回调里自取消。
- 最后一个订阅取消，底层请求 / 连接 / 计时器就释放；页面隐藏时 SDK 自己暂停（节点实时连接隐藏 30 秒后才断开），回来按同一资源重取。**切页面时一定要取消订阅。**

**Resource**（大多数数据都是）：Store 的值是 `{ data, phase, freshness, availability, error, receivedAt }`，`ResourceStore` 另有 `refresh()`：

| 字段 | 含义 | 界面上怎么处理 |
|---|---|---|
| `data` | 最近一次成功的结果；没有、换了对象、被撤权后是 `null` | 有就画，不要用空数组、0 冒充 |
| `phase` | `loading` 读取中 / `ready` 本轮结束（不代表成功） | `data` 为空且 `loading` → 加载中 |
| `freshness` | `live` 最近成功 / `stale` 断线、过期、失败 | `stale` 且有 `data` → 保留旧数据，提示「不是最新」 |
| `availability` | `ok` / `disabled`（站长关了）/ `denied`（访客无权）/ `locked`（套餐）/ `unsupported`（宿主还没做） | 非 `ok` 时没有数据，用 `format.availability()` 写原因 |
| `error` | 读取失败的公开错误 | `format.error()` 出文字，给「重试」按钮调 `refresh()` |

状态的完整写法（加载、空、错误、断线保留旧数据、无权、不支持）可参考当前模板 `src/` 内的通用横幅与订阅封装（如 React 模板 `src/sdk.tsx` 的 `useResource` / `ResourceBanner`），配方 8 是原生 DOM 最短版。

## 三、有哪些仓（一行一个）

| 入口 | 是什么 | 类型 |
|---|---|---|
| `config` / `configuration` | 站点配置（站名、导航、页脚、品牌链接、首页字段开关、`nodePage.tabs`、`pages`、`themeSettings` 主题自定义设置）；后台改了会推送。站点业务与身份设置必须遵循，视觉外观归主题自定，见 `docs/官方功能清单.md`「两层分离原则」 | `ThemeConfig` |
| `nodes` | 全站节点：`bySid`、`list`，每次推送带 `added / removed / changed`（sid）；`sortOptions` 是可用排序项 | `NodesStore` |
| `homeQuery` | 首页筛选与排序状态：`set(patch)` / `reset()`；`results` 是算好的结果（列表、各状态 / 健康 / 到期档的数量、分组） | `HomeQueryApi` |
| `overview` | 全站汇总：节点数、在线、健康分布、总速度、资源均值、到期分布 | `OverviewValue` |
| `network` | 全站各节点当前延迟与丢包，按 sid（约一分钟一次）；综合值之外，`isps` 是电信、联通、移动三格（主控算好，不要自己识别运营商或求平均），每格带最近 24 小时 `trend24h`，用法见配方 16 | `Record<sid, NetworkView>` |
| `node(sid)` | 单节点：`view`（首页那份）、`detail`、`network`、`traffic`（`setView` 切月度/当期，含 `todayUsed`）、`history(range, kind)`、`trafficHistory`、`diskHistory`、`ipInfo`（位置与风险）、`streamingUnlock`（平台解锁；`query()` 按分类、状态筛选）、`networkQuality` | `NodeHandle` |
| `networkQuality` | 网络质量页：`ranges`（站长开放的时间范围）、`board(range)`（节点×线路）、`series`、`compare`、`target`… | `NetworkQualityApi` |
| `serviceStatus` | 服务状态：`overview`（总体状态、各服务、当前与近期事件）、`service(key).history(range)`；声明 `service-status` 可接管服务状态页，不声明也可把数据放进你自己的页面 | `ServiceStatusApi` |
| `appearance` | 【可选 / v1 向后兼容】官方默认主题外观只读参考（品牌色、壁纸、毛玻璃、自定义 CSS、页面过渡开关）。自定义主题应独立拥有自身配色与材质，并通过 `settings.schema.json`（`config.themeSettings`）开放配置，不要求耦合此仓；明暗切换请直接用 `colorMode` | `AppearanceApi` |
| `features` | 各游客功能当前是否可用；关了的功能对应的仓会停源清空 | `Record<FeatureKey, FeatureValue>` |
| `connection` | 真实传输状态：`idle`（本页没有实时订阅，如网络质量页）/ `connecting`（首次连接）/ `live` / `fallback-http` / `reconnecting` / `offline`；`paused` 是页面隐藏的暂停。**只有 `reconnecting`、`offline` 是「断了」** | `ConnectionValue` |
| `preferences` | 访客的显示偏好（首页卡片/列表、排序记忆、网络看综合还是三网 `homeNetwork`…），与官方前端共用、记在本机 | `PreferencesApi` |
| `storage` | 主题私有的本机存储，按主题 id 隔离，`get(key, fallback)` / `set` / `subscribe` | `StorageApi` |
| `colorMode` | 跨主题统一的 3 态亮暗：`get()`（含 `mode` 与 `preference`）、`set('light'｜'dark'｜'system')`；首帧前自动同步 `<html data-color-mode>` | `ColorModeApi` |
| `router` | 路由：`start(handlers)`、`href(page, params)`、`navigate(href)`、`route`（当前路由仓） | `Router` |
| `assetPreview` | 游客资产汇总（价格、剩余价值、单独授权的收机溢价）；多数站点对游客是 `denied` | `AssetPreviewValue` |
| `load(name)` | 按需加载的大模块（`"map"`：世界轮廓、2D 等比裁切投影 `fitFlat`/`projectFlat`、3D 球面正交投影 `projectGlobe`/`unprojectGlobe`、大圆弧飞线 `arcPoints`、国家锚点；`"icons"`：内置 SVG 图标）；同一个只加载一次 | `LazyModules` |

## 四、单位与约定

- 字节 `B`；速度 `B/s`（要显示 bits 还是 bytes 由站点设置，**交给 `format.speed()`**，主题不要自己换算）；时间戳是**秒**（`readyAt`、历史图表的 `t` 是毫秒）；延迟 `ms`；各种 `usage` / 百分比是 0–100；`null` 永远是「没有数据」，不要显示成 0。
- 不限量的流量：`unlimited: true`，`usage` 为 `null`，**只显示已用量，不画进度条**。
- 离线或刚接入的节点，很多指标是 `null`，一律显示「--」（`format` 已经处理）。
- 站内页面链接用 `ds.router.href('node', { sid })` 生成（`/stats/<sid>`），不要手拼。

## 五、format：文字一律交给它

节点流量（周期用量、配额、今日、开机累计）传第二个参数：`ds.format.bytes(t.used, t.unitBase)`。`unitBase` 是站长给这台节点设的进位（默认 1024，按十进制计费的商家为 1000）；内存、硬盘和跨节点合计不传。

`ds.format.bytes / speed / percent / latency / loss / duration / relative / dateTime / uptime / expiry / money / os / region / protocol / state / availability / error / sort / …`，每个都返回 `Formatted`：

| 字段 | 用途 |
|---|---|
| `text` | 整段文字 |
| `num` / `unit` | 数字与单位拆开，分别放进数字格与单位格（数字右对齐、单位另占一格，值变化时位置不动） |
| `placeholder` | 该格式在合理范围内的最长输出 `{ num, unit, text }`（如百分比 `100.0` + `%`，字节 `1.00` + `TB`），用来给数字格、单位格预留宽度 |
| `fullText` | 被省略时的完整文字，放 `title` |

占位就是真实的最长输出，**直接用**：把 `placeholder.num / unit` 写进格子的 `data-ph`，样式里用不可见的伪元素按同一字体排出它撑住最小宽度，值怎么变格子都不动（React 模板见 `src/sdk.tsx` 的 `NumCell` 与 `src/style.css` 的 `.ds-val` / `.ds-cell`）。注意右对齐的数字文字起点也会被算作布局偏移（`--` → `96.0`、`9.9` → `10.0`），写法见配方「数字格」一节。边界：字节 / 速度进位到下一档（`1023 KB` 显示 `1.00 MB`，不会出 `1.02e+3`）；`null` 输出「--」之类的缺数文字，也有占位。节点历史范围的名称用 `format.historyRange(range)`。

## 六、素材、路由、存储与偏好

- 素材（国旗、系统图标）地址都由 SDK 给：节点上的 `region.flagUrl`、`os.iconUrl`，`ds.assets.flag(code)`、`ds.assets.os(platform)`。不要自己拼 `/img/...`。图片先写死宽高再加载。
- `router.start({ home, node, 'network-quality', 'service-status', notFound })`：SDK 接管站内链接点击、前进后退、滚动恢复、标题；渲染器收到 `{ params }`（节点页有 `params.sid`，服务详情有 `params.key`，服务总览没有 key），返回清理函数，切页时被调用。服务链接用 `router.href('service-status', { key })`。
- 页面外框：`router.route` 的值带 `layout`。站长把服务状态设成「独立单页」时，服务状态总览与单服务详情是 `standalone`，`<html>` 同时带 `data-ds-layout="standalone"`：不画站点导航、登录入口和站点页脚，页头写「`config.serviceStatus.siteName` 服务状态」并链回 `router.href('service-status')`，DStatus 链接照旧按 `branding`。其余页面都是 `site`。站长改了设置会随配置推送变过来，主题只要跟着 `route` 或这个属性画，不用自己判断是哪一页、哪种模式。
- 换页动画（可选）：`router.start(handlers, { viewTransition: true })` 让换页走浏览器的视图过渡。SDK 等浏览器给旧页截好图，才清理旧页、调渲染器、回顶或恢复滚动，所以长页面后退不会先跳到顶部再淡入；过渡期间 `<html data-ds-nav="forward|back">`（后退为 `back`）。主题只写样式：`::view-transition-old(root)` / `::view-transition-new(root)` 管整页淡出淡入，`view-transition-name` 让同一个东西在两页之间滑过去（同一时刻一个名字只能给一个元素，重名时浏览器会放弃整次过渡、照常换页）；入场动画写在 `html[data-ds-nav] …` 下，这个标记在旧页截图之后才出现，不会动到旧页。首屏、只换锚点、浏览器不支持（同页视图过渡 Chrome / Edge 111、Safari 18、Firefox 144 起支持）、系统开了「减少动态效果」、站长在个性化里关了「页面切换动画」时照常直接切换（主题自己另写的切页动画也看 `appearance.get().pageTransitions`）；主题自己的动画也写在 `@media (prefers-reduced-motion: no-preference)` 里。旧页和新页的淡出淡入曲线不一样时，给 `::view-transition-old(root)`、`::view-transition-new(root)` 写 `mix-blend-mode: normal`，否则两页相同的地方（顶栏、底色）会在中途变亮。
- 后台偏好自检：开发服务器（`npm run dev`）和管理员私人预览里，`ready()` 之后、每次换页后，SDK 对照站长的设置检查页面，没按设置画的在控制台报 `[DStatus 主题自检] …`（导航少了站长配置的入口、导航里出现站长没打开的页面、独立单页还显示着站点导航、页脚少了站长写的文字或链接、缺 DStatus 链接）。交付前改到没有警告。访客页面不下载也不运行。
- 偏好分两类：`preferences.*` 是和官方共用的访客偏好（首页卡片/列表这类），`storage` 是主题自己的（记主题自己的开关）。亮暗用 `colorMode`，不用自己存。

## 七、沙箱整页异常预览：常规边界默认全铺，互斥整页一键切换

正常态下的离线节点、超额/不限量、同名双盘、超长名称、零探针目标、中断未恢复服务等边界已**全部铺进默认 11 节点离线沙箱**，首屏一次即可暴露全部视觉与口径问题。点击沙箱右下角（或左下角）悬浮 **`DS 开发`** 面板的「整页异常预览」（或由 `theme check --browser` 自动注入 `?__sandbox_fault=<fault>`），仅保留 4 类物理互斥的整页异常态：

| 故障键 | 看到什么 |
|---|---|
| `empty` | 全站空态（0 节点、0 分组、0 监控目标、0 服务，测试空列表样式） |
| `disconnect` | 连接中断（首屏保留旧节点数据，WS/轮询断连，`connection` 变为 `reconnecting`/`offline`） |
| `error` | 服务端报错（接口返回 500，页面展示错误提示与「重试」入口） |
| `denied` | 访客无权（节点/网络权限关闭、各仓 `availability === "denied"`） |

正式宿主环境不存在该故障控制面。

## 八、v1.x 已知边界与注意事项

当前稳定主版本为 `1.1.0`（契约 `"1.0"`，入口 `/_theme-sdk/v1.js`，100% 向后兼容 `1.0.0`）：
- v1.1 增量补齐项（调用前建议用可选链兼容旧 1.0 宿主）：`load("map")` 的 2D 裁切与 3D 球面投影（`fitFlat` / `projectFlat` / `projectGlobe` / `unprojectGlobe` / `arcPoints`）、`format.region(r, "short")` 短地名、`assets.os(platform)`、`config.footer.showFooter`、`config.home.ispRouteEnabled`、`config.viewer.adminHref` / `logoutHref`、`config.networkQuality.maxCurves` / `tooltipLimit` / `curvePriority`、`networkQuality.query` 的 `lastIssue` 排序、服务延迟与间隔字段、`ipInfo.location.timezone` 以及 `streamingUnlock.families`（IPv4/IPv6 双出口）。
- `route-monitor`（`ds.experimental.routeMonitor`）仍是 `unsupported` 实验占位，主题按 `availability !== "ok"` 优雅跳过或展示暂不可用即可，未来正式开放后会自动就绪。
- **主题视觉外观自给自足（两层分离原则）**：站点业务与身份（站名/Logo、导航、页脚、`branding.showDStatusLink`、详情页签显隐、首页区块与字段、访客权限门禁、跨主题默认 `colorMode`）必须在所有主题中遵循；而配色体系、字体排版、表面材质与可选外观开关属于每套主题自身，统一通过 `settings.schema.json`（`config.themeSettings`）向站长开放，不要照搬或耦合官方默认主题的配色包、壁纸、毛玻璃与自定义 CSS 菜单。`ds.appearance` 与相关 `features`（`wallpaper`、`glass`、`custom-css`）仅作为 SDK v1 向后兼容的可选只读参考保留；未安装流媒体插件或尚无检测报告时，`streamingUnlock.data?.report` 为 `null`，界面须有明确空态。
- `nodes` 每个订阅者的首次同步回调里，`added` 和 `changed` 为全部可见 sid；后续推送才为相对上一帧的增减。
- `config.themeSettings` 来自 `manifest.json` 声明的 `theme.settingsSchema` 与站长在后台「设置」抽屉保存值的合并结果（未声明时为空对象 `{}`）。站长保存的字段永远公开下发给所有访客，**严禁在主题设置中存放任何密钥或私密凭据**。
- 其余实践与建议可记在 `FEEDBACK.md`。

## 九、各页首帧就绪表：`init()` 之后哪些数据已经同步可读

「首帧」就是 `await ds.init()` 之后，主题第一次同步 `subscribe` 到的值。**主控内联了的（`ready`）第一帧就能画满；没内联的（`loading`）要等一次请求，数据一定晚于首帧到——这样的区块必须先画同尺寸的骨架，晚到的数据只改文字，不改尺寸、不切换 `hidden`**（配方 16、`docs/审核标准.md` T5）。


- `ready` = 首帧就有 `data`；`loading` = 没有 `data`，`phase` 为 `loading`，要等请求。`ready*` 表示有 `data` 但 `phase` 还是 `loading`（内联的是旧一份，正在后台刷新，刷新完只改数值）。

**首页 `/`**

| 数据 | 首帧 |
|---|---|
| `config`、`configuration`、`appearance`、`connection`、`features` | ready |
| `nodes`、`overview`、`homeQuery.results` | ready |
| `network`（各节点延迟、丢包） | ready*（有数据，后台刷新；约一分钟一次） |

**节点详情 `/stats/<sid>`**

| 数据 | 首帧 |
|---|---|
| `config`、`configuration`、`appearance`、`connection`、`features` | ready |
| `node(sid).view`、`node(sid).detail` | ready |
| `nodes`（全站节点） | **loading**（详情页没有内联全站节点） |
| `node(sid).traffic`、`.network`、`.ipInfo`、`.streamingUnlock`（含 `.query()`）、`.trafficHistory(…)`、`.diskHistory(…)`、`.history(…)` | **loading**（各自一次请求） |

**网络质量 `/network-quality`**

| 数据 | 首帧 |
|---|---|
| `config`、`configuration`、`appearance`、`connection`、`features` | ready |
| `networkQuality.ranges`、`.board(24h)`、`.compare([…], 24h)`、`.target(…, 24h)` | ready（实测的是 24h；别的时间范围没测，按 loading 对待） |
| `networkQuality.series(sid, 24h)` | **loading** |

**服务状态 `/service-status`、服务详情 `/service-status/services/<key>`**

| 数据 | 首帧 |
|---|---|
| `config`、`configuration`、`appearance`、`connection`、`features` | ready |
| `serviceStatus.overview`（总览页） | ready |
| `serviceStatus.service(key).history(range)`（详情页地址里的范围，缺省 `7d`） | ready；换别的范围 **loading** |

看到的几个后果：节点详情页除 `detail` 外全是晚到的，流量、线路延迟、IP、流媒体、历史曲线都要先画好固定尺寸的位置；`traffic` 决定「月度 / 当期」按钮可不可用，首帧用 `disabled`，别用 `hidden`。

游客硬盘明细和历史序列的 `mountId` 标识同一节点的同一挂载位置。展示用 `mount`，两行可能同名。主分区历史用 `principalMountId` 关联。旧数据没有标识时可按挂载名关联。
