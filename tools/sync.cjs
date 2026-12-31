#!/usr/bin/env node
// 从 shared/ 同步到 PC 源码、GitHub Pages 发布目录和小程序。
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')

const root = path.join(__dirname, '..')
const shared = path.join(root, 'shared')
const pc = path.join(root, 'pc')
const docs = path.join(root, 'docs')
const mp = path.join(root, 'miniprogram')
const dataFiles = ['papers.js', 'practice.js', 'workbook.js', 'subjects.js']
const assets = ['mark.svg', 'student.pdf', 'parent.pdf']
const publish = ['app.js', 'index.html', 'mark.svg', 'papers.js', 'parent.pdf', 'practice.js', 'student.pdf', 'style.css', 'subjects.js', 'workbook.js']
const keep = new Set(['pages', 'homework', '.nojekyll'])
const exportsOf = {
  'papers.js': 'module.exports = { papers }',
  'practice.js': 'module.exports = { topics }',
  'workbook.js': 'module.exports = { groups, workbook }'
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), {recursive: true})
  fs.copyFileSync(from, to)
}

function copyPages(fromDir, toDir) {
  fs.mkdirSync(toDir, {recursive: true})
  const names = fs.readdirSync(fromDir).filter(name => name.endsWith('.webp')).sort()
  for (const name of fs.readdirSync(toDir)) {
    if (name.endsWith('.webp') && !names.includes(name)) fs.unlinkSync(path.join(toDir, name))
  }
  for (const name of names) copyFile(path.join(fromDir, name), path.join(toDir, name))
}

function writeMiniData() {
  fs.mkdirSync(path.join(mp, 'data'), {recursive: true})
  for (const [name, line] of Object.entries(exportsOf)) {
    const body = fs.readFileSync(path.join(shared, name), 'utf8').replace(/\s*$/, '')
    fs.writeFileSync(path.join(mp, 'data', name), body + '\n\n' + line + '\n')
  }
  const subjects = fs.readFileSync(path.join(shared, 'subjects.js'), 'utf8').replace(/\s*$/, '')
  fs.writeFileSync(path.join(mp, 'data', 'subjects.js'),
    "const { papers } = require('./papers')\n" +
    "const { topics } = require('./practice')\n" +
    "const { groups, workbook } = require('./workbook')\n\n" +
    subjects + '\n\nmodule.exports = { subjects }\n')
}

function publishPc() {
  fs.mkdirSync(docs, {recursive: true})
  for (const name of fs.readdirSync(docs)) {
    if (keep.has(name)) continue
    if (!publish.includes(name)) fs.rmSync(path.join(docs, name), {recursive: true, force: true})
  }
  for (const name of publish) copyFile(path.join(pc, name), path.join(docs, name))
  copyPages(path.join(pc, 'pages'), path.join(docs, 'pages'))
}

for (const name of dataFiles) copyFile(path.join(shared, name), path.join(pc, name))
for (const name of assets) copyFile(path.join(shared, name), path.join(pc, name))
copyPages(path.join(shared, 'pages'), path.join(pc, 'pages'))
publishPc()
writeMiniData()

const convert = spawnSync('python3', [path.join(__dirname, 'convert_miniprogram.py')], {stdio: 'inherit'})
if (convert.status !== 0) process.exit(convert.status || 1)
console.log('synced shared -> pc, docs, miniprogram')
