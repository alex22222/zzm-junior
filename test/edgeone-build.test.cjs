const test = require('node:test')
const assert = require('node:assert/strict')
const { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs')
const { join, relative } = require('node:path')
const { execFileSync } = require('node:child_process')

const root = join(__dirname, '..')
const local = join(root, '.local')

function filesUnder(directory) {
  if (!existsSync(directory)) return []
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(directory, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort()
}

function makers(command, cwd) {
  return execFileSync('makers', [command, '--json'], {
    cwd,
    env: { ...process.env, PAGES_SOURCE: 'skills' },
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024
  })
}

test('synthetic production package builds Blob handlers and preserves static routes', () => {
  mkdirSync(local, { recursive: true })
  const project = mkdtempSync(join(local, 'edgeone-build-test-'))
  try {
    cpSync(join(root, 'cloud-functions'), join(project, 'cloud-functions'), { recursive: true })
    cpSync(join(root, 'package.json'), join(project, 'package.json'))
    cpSync(join(root, 'package-lock.json'), join(project, 'package-lock.json'))
    writeFileSync(join(project, 'index.html'), '<!doctype html><title>synthetic build fixture</title>\n')

    makers('build', project)
    makers('generate-routes', project)

    const output = join(project, '.edgeone')
    const files = filesUnder(output)
    assert.ok(files.includes('assets/index.html'), `static index missing from ${files.join(', ')}`)
    assert.ok(files.includes('cloud-functions/api-node/index.mjs'), `merged handler missing from ${files.join(', ')}`)
    assert.ok(files.includes('cloud-functions/api-node/config.json'), `function config missing from ${files.join(', ')}`)
    const handler = readFileSync(join(output, 'cloud-functions/api-node/index.mjs'), 'utf8')
    assert.ok(handler.includes('zzm-homework'), 'Blob namespace was not bundled into the handler')
    assert.ok(handler.includes('HOMEWORK_PUBLIC_ORIGIN'), 'Public origin configuration was not bundled')
    const routesPath = join(output, 'routes.json')
    assert.ok(existsSync(routesPath), 'routes.json was not generated')
    const routes = JSON.parse(readFileSync(routesPath, 'utf8'))
    assert.equal(routes.routes[0].handle, 'filesystem')
    for (const route of ['upload-grants', 'objects', 'manifest', 'operator']) {
      assert.ok(
        routes.routes.some(item => item.src === `^/api/homework/${route}$` && item['server-name'] === 'api-node'),
        `${route} function route missing from ${JSON.stringify(routes)}`
      )
    }
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})
