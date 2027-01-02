// Generate an isolated build input; never link or deploy from this script.
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const repo = path.resolve(__dirname,'../..')
const dest = path.resolve(process.argv[2] || '.')
if (dest === repo || fs.readdirSync(dest).length || !fs.realpathSync(dest).includes('manifest-cas-build-')) {
  throw new Error('provide an empty, disposable manifest-cas-build-* directory')
}
fs.cpSync(path.join(repo,'cloud-functions'),path.join(dest,'cloud-functions'),{recursive:true})
const api = path.join(dest,'cloud-functions/api/homework')
fs.copyFileSync(path.join(__dirname,'manifest.mjs'),path.join(api,'manifest.mjs'))
fs.copyFileSync(path.join(__dirname,'handler.mjs'),path.join(dest,'cloud-functions/manifest-handler.mjs'))
const modulePath = path.join(api,'manifest.mjs')
fs.writeFileSync(modulePath, fs.readFileSync(modulePath,'utf8').replace('./handler.mjs','../../manifest-handler.mjs'))
fs.writeFileSync(path.join(api,'manifest.js'),"export {onRequest,onRequestGet,onRequestPatch,onRequestPut} from './manifest.mjs'\n")
const base = JSON.parse(fs.readFileSync(path.join(repo,'package.json'),'utf8'))
base.dependencies['@edgeone/makers-pg'] = '0.0.2'
fs.writeFileSync(path.join(dest,'package.json'),JSON.stringify(base,null,2)+'\n')
fs.copyFileSync(path.join(repo,'package-lock.json'),path.join(dest,'package-lock.json'))
const install = spawnSync('npm',['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund'],{cwd:dest,stdio:'inherit'})
if (install.status !== 0) process.exit(1)
fs.writeFileSync(path.join(dest,'index.html'),'<!doctype html><title>Isolated manifest CAS</title>\n')
