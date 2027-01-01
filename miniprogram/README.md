# 微信小程序

这是我的DTC的小程序端。用微信开发者工具打开本目录，不要打开仓库根目录。当前绑定已注册小程序「A 空间打卡」，AppID `wxa3591edcdc8d4551`。名称审核通过前，后台仍可能显示旧名称。

底部栏目是总览、数学、作业、错题。每份测验单独分包，练习册也按学生册和家长册拆开。卷面和练习册使用 JPEG，因为上传包不接收 WebP 和 PDF。

题目数据来自仓库 `shared/`。改内容后在仓库根目录运行 `node tools/sync.cjs`，再回到开发者工具编译。

作业读取公开清单 `https://learn.spaceflag.site/homework/files.json`。PDF、Word、PPT 可打开，英语听力可播放。播放前请打开手机侧面的静音键，作业页和播放条都会提示这一点。旧版「A空间打卡」页面路径会回到总览。个人主体小程序不能使用 web-view，HTML 作业页和电脑版网站改为复制公开链接，再到浏览器打开。正式发布前，要在微信公众平台把 `learn.spaceflag.site` 配到 request 和 downloadFile 合法域名。作业原件不打进小程序包。
