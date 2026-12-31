# 微信小程序

这是学习回看的小程序端。用微信开发者工具打开本目录，不要打开仓库根目录。

底部栏目是总览、数学、作业、错题。每份测验单独分包，练习册也按学生册和家长册拆开。卷面和练习册使用 JPEG，因为上传包不接收 WebP 和 PDF。

题目数据来自仓库 `shared/`。改内容后在仓库根目录运行 `node tools/sync.cjs`，再回到开发者工具编译。

作业读取公开清单 `https://alex22222.github.io/zzm-junior/homework/files.json`。开发者工具需关闭合法域名校验；真机预览要把 `alex22222.github.io` 加到 request 和 downloadFile 合法域名。作业原件不打进小程序包。
