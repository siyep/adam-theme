# Adam Theme for DStatus

暖黑星尘观测台主题：12.16 万颗分形域扭曲星云与随机游走不规则星团（无黑洞、无十字星）、64 轨流星雨，香槟金 + 薄荷绿配色，动态心电图心跳卡与到期提醒。

当前版本：**1.8.6**

## 效果图

![首页](screenshots/home.png)

![网络质量](screenshots/network-quality.png)

## 直接下载使用

两个版本可选：

- **[`Adam-1.8.5.zip`](Adam-1.8.5.zip)（完整版，更精美）**：完整星云与全部效果，网络正常优先选这个。
- **[`Adam-1.8.6.zip`](Adam-1.8.6.zip)（弱网缩减版）**：次级页懒加载、星云噪声查表、浅色延迟绘制，首页 JS -37.6%，弱网打开更快。

下载后在 DStatus 面板「主题管理」里上传 zip 包即可安装启用。

要求：DStatus ≥ 2.26.12.009。

SHA-256（可选校验，安装不需要）：
- 1.8.5：`9fbe760de4d0ff994c58e5f81ed2d60c2f670fbe6e441e1aa469112e5391f4ce`
- 1.8.6：`b1f4309f3ed2f16d5fa1793a55c0b768d14c66de6c079ae1e684c567d2bd2513`

## 从源码构建

```bash
npm install
npm run build
npm run check
npm run pack
```

构建产物在 `out/`。

## 说明

- 前台访客主题，覆盖 home / node / network-quality / service-status 四个页面。
- 1.8.6 性能优化：次级页路由懒加载、星云噪声查表、浅色模式延迟绘制，视觉与 1.8.5 一致。

## 来源说明

设计灵感借鉴自 mjj.co.fo 的 Colex 主题风格，感谢原作者。代码基于 DStatus 官方主题模板原创开发，未复制对方源码。

## License

MIT
