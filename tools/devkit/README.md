# Dev Kit

帮助 Codex 通过原生 `mcpapps` 定位、查看和操作当前聊天中已经打开的插件 UI，并确认操作结果。

当前作为 Reader 仓库中的独立子目录试用。先在实际工作中判断价值，后续再决定是否拆成独立项目。通用内容集中在本目录，不依赖 Reader 的业务代码。

## 在 Reader 中使用

1. 在当前 Codex 聊天的侧栏中打开并展开 Reader。
2. 使用项目级 `$plugin-ui` skill，说明目标与期望结果，例如：

```text
使用 $plugin-ui 查看当前 Reader 页面，打开目录面板并确认结果，然后恢复原界面。
```

项目级发现入口是 [`.agents/skills/plugin-ui`](../../.agents/skills/plugin-ui/SKILL.md)，只负责加载本目录中的通用 skill。如果当前会话尚未发现入口，可以明确要求读取 `tools/devkit/skills/plugin-ui/SKILL.md`。

实际控制能力由 Codex 原生工具提供，不需要额外构建、启动服务或注册 MCP server。

## 提供的内容

| 内容 | 作用 |
| --- | --- |
| [plugin-ui skill](skills/plugin-ui/SKILL.md) | 目标定位、界面观察、操作与结果确认 |
| [mcpapps 参考](skills/plugin-ui/references/mcpapps.md) | 原生接口用法、截图和常见情况 |

使用者只需明确要操作哪个页面、希望完成什么。Skill 会复用当前页面状态，在操作后检查实际变化。

## 维护方式

```text
tools/devkit/
  README.md
  skills/plugin-ui/
    SKILL.md
    references/mcpapps.md
```

通用流程在此维护，Reader 项目入口不复制实现。保留这一边界，便于将来整体提取目录。

本目录不保存一次性的实测报告、截图或操作日志。Reader 原有的构建与测试流程继续使用项目自身工具。
