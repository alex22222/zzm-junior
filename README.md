# 学习回看

同一套六年级上学期材料，分成两个客户端。界面、文案和功能改动要同时改 PC 和小程序，不要只改一端。

| 版本 | 目录 | 打开方式 |
| --- | --- | --- |
| PC 版 | [`pc/`](pc/) | 浏览器打开本机页面，或访问 GitHub Pages |
| 微信小程序 | [`miniprogram/`](miniprogram/) | 用微信开发者工具打开该目录 |
| 共用内容 | [`shared/`](shared/) | 卷面记录、练习、错题册和脱敏图片 |
| 网站发布 | [`docs/`](docs/) | GitHub Pages 只发布这一份 PC 静态站 |

线上 PC 版：https://learn.spaceflag.site/
公开作业：同一地址打开“每日作业”，或直接读取 [`docs/homework/files.json`](docs/homework/files.json)。

改内容只动 `shared/`，然后在仓库根目录运行：

```sh
node tools/sync.cjs
```

同步会更新 PC 源码、`docs/` 发布副本，以及小程序的数据模块和 JPEG 图片。每日作业由 `python3 tools/publish_homework.py` 发布到 `docs/homework/`。钉钉同步结束后会执行 `python3 tools/publish_homework.py --push --deploy`：GitHub Pages 继续保留一份，同时把 `docs/` 部署到 EdgeOne，公开地址是 https://learn.spaceflag.site/ 。已有的同名文件会跳过。含学生姓名的材料不会发布。作业原件不进入小程序包。

生产部署只从 `/Users/henry/projects/zzm-junior` 的 `main` 执行，并先跑 `python3 tools/assert_release_source.py`。隔离工作区可以改代码，但要先合进 `main` 并推送，再部署网站和上传小程序。

## PC 版

双击 `pc/index.html`，或按 [`pc/README.md`](pc/README.md) 做本机预览。打开后默认进入每日作业，头部显示当天最新上传或最近一次的作业。数学可从导航进入回看和专题，点一条记录即可对照题纸、答题卡与卷面批注。练习答案默认收起。物理、化学暂未开放，先不展示。

GitHub Pages 继续发布 `docs/`，相对路径兼容 `/zzm-junior/`。请勿把整个仓库当作网站根目录。

## 微信小程序

用微信开发者工具打开 `miniprogram/`。说明见 [`miniprogram/README.md`](miniprogram/README.md)。当前绑定已注册小程序 AppID `wxa3591edcdc8d4551`。小程序不能直接使用 WebP 和 PDF，同步脚本会把共用材料转成 JPEG，并按卷拆到分包。作业读取 https://learn.spaceflag.site/homework 。

## 增加下一份数学测验

1. 在仓库外保留原件。用本机工具转正、裁边，永久裁掉或实色盖住身份栏、学校标识、二维码、条码、成绩总栏、边缘和透印。导出单层 PNG 或 JPEG，放大检查。无法确认时只用匿名文字重新排出必要题干和作答，注明“转录，原图待核实”。不要上传给识别服务。
2. 用桌面 Chrome 打开 `tools/entry.html`。填一个新编号（如 `s11`）和中性卷名。逐张选已脱敏的图，选择题纸、答题卡或题答同页。填首题号，依次点每题中间。若同页正题后有附加题，先勾选再按组定位。工具不支持单独导出纯附加题页或录入附加题分析。检查无误后下载。按原名放进 `shared/pages/`。工具会重新编码，生成不带照片元数据的 WebP，仍须肉眼检查像素。
3. 在本机读卷、复算。把题纸、卡上作答、批注分别写进卷面记录。另写 AI 分析和核对方法，选对应专题。空白、答错和待核实分别标注。录入页只负责整理，不会自动判卷。检查单卷小结和材料缺口。
4. 生成记录。保持前面的逗号，将整段粘贴至 `shared/papers.js` 最后一个 `]` 之前。运行 `node tools/sync.cjs`。重新打开 PC 首页，核对题号和分析。要加练习，可在 `shared/practice.js` 对应专题的 `drills` 末尾追加一项 `[题干, 答案, [步骤一, 步骤二]]`，各段用引号包住。按原式独立验算后再同步。
5. 核对各专题的 `why` 和首页建议。首版按卷名排列，若补第 06 套或更换首练专题，也要更新 `pc/app.js` 中的首页与档案说明。请勿根据照片时间推断考试日期。

## 以后加入物理或化学

先在仓库外收齐原件并完成脱敏。再为该科目准备与数学相同的卷面记录、专题和练习，写入独立数据后接到 `shared/subjects.js` 对应科目，并把 `ready` 改为可用。图片不要与数学卷编号冲突。没有逐页核对前，保持空状态。改完后运行同步。

## 本地复核

在仓库根目录执行 `node --test`（使用 Node.js 22 或更新版本）。测试核对题目和作答覆盖、专题关联、首版 24 道变式结果、科目空状态、发布白名单、两端内容一致和 WebP 结构。新加的题要另外验算。另用浏览器和小程序开发者工具逐页核对内容与遮挡，自动检查无法识别所有手写信息。

提交前逐文件检查暂存清单和历史。本机预览、提交、推送与发布各自独立。
