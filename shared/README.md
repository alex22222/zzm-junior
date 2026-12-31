# 共用内容

PC 版和小程序都从这里取材料。不要在 `pc/`、`docs/` 或 `miniprogram/data/` 里单独改卷面记录。

- `papers.js`：测验档案
- `practice.js`：专题与变式
- `workbook.js`：错题索引与重练
- `subjects.js`：科目目录
- `pages/*.webp`：已脱敏卷面
- `student.pdf`、`parent.pdf`：公开练习册
- `mark.svg`：站点图标

改完后回到仓库根目录运行 `node tools/sync.cjs`。
