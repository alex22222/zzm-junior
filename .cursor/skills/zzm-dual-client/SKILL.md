---
name: zzm-dual-client
description: Keep 学习回看 PC and 我的DTC mini-program in sync. Use whenever changing UI, copy, homework, math review, print, navigation, theme, deploy, or when the user mentions PC, 小程序, 总览, 总揽, 上线, or 部署 for this learning site.
---

# PC 和小程序一起改

以后我说的两个都要改（PC， 小程序），不要漏。不要我每次都提醒。

## 范围

产品代码在 `/Users/henry/projects/zzm-junior`。

- PC 源码：`pc/`
- 公开站副本：`docs/`，改完后运行 `node tools/sync.cjs`
- 小程序：`miniprogram/`
- 微信开发者工具必须打开 `/Users/henry/projects/zzm-junior/miniprogram`，不要用 `/Users/henry/WeChatProjects/zzm-junior`

用户说的「总揽」就是「总览」。界面上不要再出现「总览」「总揽」「学习总览」「数学总览」。数学科目页用「数学回看」，PC 科目栏目第一项用「回看」。

## 每次改动

1. 先列出这次会影响的 PC 页面和小程序页面。
2. 两边一起改：文案、导航、默认首页、作业操作、主题、未开放科目。
3. 运行 `node tools/sync.cjs && node --test test/*.cjs`。
4. 在浏览器核对 PC，在微信开发者工具核对小程序。只改一端或只看一端，都不算完成。
5. 用户说「上线」「部署」「提交push」时，PC 部署和小程序体验版上传都要做。不要提交微信审核或发布，除非用户明确要求。

## 完成前自检

- [ ] `pc/`、`docs/`、`miniprogram/` 都已按同一意图改完
- [ ] 搜索 `总览|总揽`，用户可见文案里没有残留
- [ ] PC 浏览器和小程序模拟器都看过对应页面
