# 原生 mcpapps 操作参考

本文件说明原生 mcpapps 的常用操作。使用时以会话返回的工具文档为准。

## 连接与读取

首次使用、尚未选择浏览器时，按 `cua_repl` 的初始化规则单独执行入口调用，并阅读返回的说明：

```javascript
await cua.getBrowser({ id: "mcpapps" });
```

已选择过的浏览器直接复用。查找当前聊天侧栏的页面：

```javascript
await cua.listTabs({ browser: "mcpapps" });
```

从真实返回结果中确定 `observedTabId`，再绑定：

```javascript
let pluginTab = await cua.getTab(observedTabId, { browser: "mcpapps" });
```

绑定通常会返回初始 DOM。需要新观察时调用 `pluginTab.getAXState()`；在 DOM-only 页面上返回的是 DOM 状态，不含可供数字点击的 AX 索引。

## 操作示例

只有当前 DOM 确实存在相应控件时，才使用该名称构造 locator。例如 Reader 目录面板：

```javascript
await pluginTab.playwright.getByRole("button", {
  name: "目录（T）",
  exact: true
}).click();
await pluginTab.getAXState();
```

确认新状态出现“笔记目录”后，可以截图；需要恢复时，根据新观察中的“关闭目录”按钮关闭面板，再读一次状态。

填写和选择同样使用当前文档支持的 `getByLabel`、`fill`、`selectOption` 等 locator 方法。名称重复时按所在 dialog、区域或标签消除歧义，而不是直接使用 `first()`。

## 截图与结果展示

当前接口的 `pluginTab.screenshot({ fullPage: false })` 返回 JPEG 字节。先读取当前截图文档确认格式，用 `cua_repl` 中可用的文件 I/O 保存，最终回复使用绝对路径内嵌图片。

截图用于说明页面结果，DOM 用于说明控件和状态。两者各取所需，不必每次操作都重复采集完整页面。

tab ID 用于定位当前页面，不是以后可硬编码复用的常量。结果说明聚焦用户要完成的行为；临时展开菜单或面板时，说明是否已恢复。

## 常见情况

| 情况 | 处理 |
| --- | --- |
| tab 列表为空 | 让用户在当前聊天侧栏展开目标插件，不判定为安全拦截 |
| 页面仅 inline 显示 | 需要用户展开到当前工具支持的侧栏表面 |
| handle 失效 | 重新列出页面并确认目标 |
| 点击后无变化 | 检查新 DOM 中的遮挡、禁用、弹层和错误，不盲目重复 |
| 需要键盘快捷键或原生文件选择 | 核对当前接口是否支持；不把普通 locator 点击等同于原生输入 |
| 页面含嵌套 frame | 按当前接口的 frame 与截图能力处理，不推定与普通网页相同 |

这些限制只决定当前步骤如何完成，不要求扩大到插件安装、全局设置或独立运行环境。
