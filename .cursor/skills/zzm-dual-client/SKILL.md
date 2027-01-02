---
name: zzm-dual-client
description: Keep 学习回看 PC and 我的DTC mini-program in sync. Use whenever changing UI, copy, homework, math review, print, share, navigation, theme, deploy, or when the user mentions PC, 小程序, 总览, 总揽, 上线, 部署, 转发微信, or 打印 for this learning site.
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

## 发布只认主目录 main

同一仓库同时有主目录、Orca 隔离工作区和微信开发者工具旧副本。它们都能部署到同一个 EdgeOne 项目，也能上传同一个小程序 AppID。

1. 隔离工作区只用于改代码和本地核对。不要从 `/Users/henry/orca/workspaces/zzm-junior/` 部署网站或上传小程序。
2. 上线前把隔离区改动合进 `/Users/henry/projects/zzm-junior` 的 `main`，推送到 GitHub，再从主目录发布。
3. 部署前运行 `python3 tools/assert_release_source.py`。目录不是主目录、分支不是 `main`、或本地 `main` 与 `origin/main` 不一致时，停止发布。
4. 覆盖线上前，对照当前线上功能和准备发布的代码。线上已有、主线没有的功能，例如「转发微信」，先合并再发布，不要用旧主线直接盖掉。
5. 小程序体验版版本号只递增，不复用已经上传过的号。

## 完成前自检

- [ ] `pc/`、`docs/`、`miniprogram/` 都已按同一意图改完
- [ ] 搜索 `总览|总揽`，用户可见文案里没有残留
- [ ] PC 浏览器和小程序模拟器都看过对应页面
- [ ] 若本次要上线：发布源是主目录 `main`，且没有丢掉线上已有功能
