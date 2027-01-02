# PC 版

这是学习回看的电脑端。页面、样式和交互在本目录；题目、图片和 PDF 由 `shared/` 同步过来。

在电脑上双击 `index.html`。打开后默认进入每日作业，头部显示当天最新上传或最近一次的作业。旧的数学链接如 `#papers`、`#paper/s04/20`、`#workbook` 仍然可用。科目首页分别是 `#math`、`#physics`、`#chemistry`。每日作业入口是 `#homework`。

公开站点 https://learn.spaceflag.site/ 可以打印已发布的每日作业。本机预览仍走作业站。要在本机查看最新作业，先确认作业站已在 `http://127.0.0.1:8765` 运行，再于仓库根目录执行：

```sh
node tools/preview.cjs
```

浏览器打开 `http://127.0.0.1:18762/zzm-junior/`。用 Ctrl+C 停止。

人工补传是本机备用通道。钉钉群文件没有自动同步下来时，先在电脑钉钉「2026级2班」手动下载，再用 `MANUAL_UPLOAD_ENABLE=1 node tools/preview.cjs` 启动预览，打开每日作业底部的“人工补传”。输入专用 CloudBase 操作者账号和密码后，本机完成隐私检查，EdgeOne Blob 上传与 CloudBase CAS 发布共用本次操作者会话；密码和 access token 不进入 URL、文件、命令参数或日志，提交后自动注销。真实发布需另外配置 `MANUAL_UPLOAD_PUBLISH=1` 及审查过的非密发布配置。公开页不接收上传。

`docs/` 是公开站点的发布副本，内容应与本目录的静态文件一致。改页面后如需发布到 https://learn.spaceflag.site/ ，先同步，再在主目录 `main` 上运行 `python3 tools/deploy_edgeone.py`。不要从隔离工作区部署。
