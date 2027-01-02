const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const {createHash, randomUUID} = require('node:crypto')
const {execFileSync} = require('node:child_process')
const test = require('node:test')

test('local PostgreSQL: independent writers, lost response, permissions, history and rollback', async t => {
  const {default: EmbeddedPostgres} = await import(require.resolve('embedded-postgres'))
  const {manifestHandler, makersRpc} = await import('./handler.mjs')
  const {cloudbaseRpc} = await import('./cloudbase-rpc.mjs')
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'manifest-cas-'))
  const socket = net.createServer()
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
  const {port} = socket.address()
  await new Promise(resolve => socket.close(resolve))
  const pg = new EmbeddedPostgres({databaseDir:dir, port, user:'postgres', password:randomUUID(),
    initdbFlags:['--encoding=UTF8','--locale=C'], persistent:false, onLog() {}})
  const clients = []
  let started = false
  t.after(async () => {
    try { for (const client of clients) await client.end() } finally {
      try { if (started) await pg.stop() } finally { await fs.rm(dir, {recursive:true, force:true}) }
    }
  })
  await pg.initialise()
  await pg.start()
  started = true
  async function connect() {
    const client = pg.getPgClient()
    await client.connect()
    clients.push(client)
    return client
  }
  const owner = await connect(), a = await connect(), b = await connect()
  t.diagnostic((await owner.query('SHOW server_version')).rows[0].server_version)
  await owner.query('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role')
  const schema = await fs.readFile(path.join(__dirname, 'schema.sql'), 'utf8')
  await owner.query(schema)
  await owner.query(`CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS text LANGUAGE sql STABLE AS
    $$ SELECT current_setting('request.jwt.claim.sub',true) $$`)
  await owner.query(await fs.readFile(path.join(__dirname, 'cloudbase-identity.sql'), 'utf8'))
  const subject = '9876543210123456789'
  await owner.query("INSERT INTO homework_manifest.caller_grant VALUES (true,$1,clock_timestamp()+interval '1 hour',null)",[subject])
  const sha = bytes => createHash('sha256').update(bytes).digest('hex')
  const legacy = 'https://alex22222.github.io/zzm-junior/homework/files/%E6%95%B0%E5%AD%A6/'
  const history = Array.from({length:77}, (_, i) => {
    const name = `旧 + ${i} &.txt`
    return {name, subject:'数学', updated_at:null, size:4, sha256:sha(String(i % 76)), url:legacy+encodeURIComponent(name)}
  })
  history[76] = {...history[0]} // Preserve an exact existing duplicate, not just a shared SHA.
  const payload = files => JSON.parse(execFileSync('python3', ['-B','-c', `
import json,sys
from tools.homework_state import FileEntry, semantic_fingerprint
files=json.load(sys.stdin)
counts={s:sum(r['subject']==s for r in files) for s in ('语文','数学','英语','未分类')}
print(json.dumps(dict(files=files, counts=counts, fingerprint=semantic_fingerprint([FileEntry(**{k:v for k,v in r.items() if k!='size'}) for r in files],counts))))
`], {input:JSON.stringify(files)}))
  const initial = {...payload(history), published_at:'2027-01-01T00:00:00+00:00', skipped_private_count:0,
    last_sync:{ok:true,dry_run:false,finished_at:'2027-01-01T00:00:00+00:00'}}
  const check = await owner.query(`SELECT homework_manifest.urlencode($1,false) AS url, current_setting('server_encoding') AS encoding`, [history[0].name])
  assert.equal(check.rows[0].url, encodeURIComponent(history[0].name), check.rows[0].encoding)
  assert.equal((await owner.query('SELECT homework_manifest.valid_manifest($1) AS valid',[initial])).rows[0].valid,true)
  const productionFile = {...history[0], name:'production.txt', url:'https://learn.spaceflag.site/api/homework/objects?sha256='+history[0].sha256+'&name=production.txt'}
  assert.equal((await owner.query('SELECT homework_manifest.valid_manifest($1) AS valid',
    [payload([productionFile,...history.slice(1)])])).rows[0].valid,true)
  for (const role of ['anon', 'authenticated']) {
    await a.query(`SET ROLE ${role}`)
    await assert.rejects(a.query('SELECT public.homework_write_manifest(NULL, $1)', [initial]), {code:'42501'})
    await assert.rejects(a.query('DELETE FROM homework_manifest.current_pointer'), {code:'42501'})
    await a.query('RESET ROLE')
  }
  await a.query('SET ROLE authenticated')
  for (const denied of ['', randomUUID(), '0'+subject, subject+' ', subject.slice(0,-1), '9876543210123456788']) {
    await a.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[denied])
    await assert.rejects(a.query('SELECT public.homework_read_manifest()'),{code:'42501'})
    await assert.rejects(a.query('SELECT public.homework_write_manifest(NULL,$1)',[initial]),{code:'42501'})
  }
  await assert.rejects(a.query('SELECT * FROM homework_manifest.caller_grant'),{code:'42501'})
  for (const client of [a,b]) {
    await client.query('SET ROLE authenticated')
    await client.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[subject])
  }
  await assert.rejects(a.query('DELETE FROM homework_manifest.current_pointer'), {code:'42501'})
  const rpc = client => makersRpc({rpc:async (name, args) => {
    try {
      const result = args ? await client.query('SELECT public.homework_write_manifest($1,$2) AS value', [args.expected_revision,args.manifest]) :
        await client.query('SELECT public.homework_read_manifest() AS value')
      return {data:[result.rows[0].value]}
    } catch (error) { return {error:{code:error.code}} }
  }})
  const key = randomUUID()
  const cloudRpc = client => cloudbaseRpc({environment:'isolated-fixture', bearer:key, fetcher:async (url,opts) => {
    assert.equal(opts.redirect,'error')
    assert.equal(opts.cache,'no-store')
    assert.equal(opts.method,'POST')
    assert.equal(opts.headers.Authorization,`Bearer ${key}`)
    const name = new URL(url).pathname.split('/').at(-1)
    assert.equal(url,`https://isolated-fixture.api.tcloudbasegateway.com/v1/rdb/rest/rpc/${name}`)
    const result = await rpc(client)(name,name === 'homework_write_manifest' ? JSON.parse(opts.body) : undefined)
    const statuses = {PT409:409,'22023':400,'42501':403}
    return result.error ? Response.json(result.error,{status:statuses[result.error.code] || 503}) : Response.json(result.data)
  }})
  const handlers = [a,b].map(client => manifestHandler({rpc:cloudRpc(client), syncKey:key}))
  const call = (handler, method, envelope, auth = true, versioned = false) => handler(new Request('https://fixture.test/manifest' + (versioned ? '?revision=1' : ''), {
    method, headers:auth ? {Authorization:`Bearer ${key}`} : {}, body:envelope && JSON.stringify(envelope)
  }))
  const write = (handler, expected_revision, manifest) => call(handler,'PATCH',{expected_revision, manifest})
  assert.equal((await call(handlers[0],'PUT', initial)).status, 405)
  assert.equal((await call(handlers[0],'PATCH', {expected_revision:null, manifest:initial}, false)).status, 401)
  assert.equal((await call(handlers[0],'GET')).status, 404)
  for (const invalid of [{...initial,fingerprint:'f'.repeat(64)}, {...initial,counts:{...initial.counts,数学:76}},
    {...initial,files:[{...history[0],size:'4'},...history.slice(1)]},
    payload([{...history[0],url:'https://untrusted.test/file'},...history.slice(1)])]) {
    assert.equal((await write(handlers[0],null,invalid)).status,400)
  }
  async function race(expected, left, right) {
    const statuses = (await Promise.all([write(handlers[0],expected,left),write(handlers[1],expected,right)])).map(r=>r.status).sort()
    assert.deepEqual(statuses, [200,409])
    return statuses.join('/')
  }
  const firstRace = await race(null, initial, initial)
  const read = async () => (await call(handlers[0],'GET',undefined,true,true)).json()
  const first = await read()
  assert.deepEqual(first.payload, initial)
  for (const rows of [[...history,{...history[0],name:'extra.txt',url:legacy+'extra.txt'}], [...history,history[0]], history.slice(1)]) {
    assert.equal((await write(handlers[0],first.revision,payload(rows))).status,400)
    assert.deepEqual(await read(),first)
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM homework_manifest.history')).rows[0].n,1)
  }
  assert.deepEqual(await (await call(handlers[0],'GET',undefined,false)).json(), initial)
  assert.equal((await call(handlers[0],'GET',undefined,false,true)).status, 401)
  const added = id => payload([...history,{name:id+'.txt',subject:'英语',updated_at:'2027-01-01T01:00:00+00:00',size:3,
    sha256:sha(id),url:`https://homework-probe.spaceflag.site/api/homework/objects?sha256=${sha(id)}&name=${id}.txt`}])
  const boundaries = [
    ['é.PdF','2024-02-29T23:59:59Z',true], ['e\u0301.PdF','2024-02-29',false],
    ['😀'.repeat(88)+'.TXT',null,true], ['😀'.repeat(89)+'.TXT',null,false],
    ['case.DoCx','2025-02-29',false], ['case.TXT','2024-02-29T24:00:00Z',false],
    ['case.PDF','2024-02-29T01:00:00+24:00',false], ['case.PＤF','2024-02-29',false]
  ]
  const python = JSON.parse(execFileSync('python3',['-B','-c',`
import json,sys,unicodedata
from pathlib import Path
from tools.blob_publisher import MIME_TYPES
from tools.homework_publish import _timestamp
def check(name, stamp):
    try: _timestamp(stamp)
    except ValueError: return False
    return name == unicodedata.normalize('NFC',name) and len(name.encode('utf-16-le'))//2 <= 180 and Path(name).suffix.lower() in MIME_TYPES
print(json.dumps([check(name,stamp) for name,stamp,_ in json.load(sys.stdin)]))
`], {input:JSON.stringify(boundaries)}))
  for (const [i,[name,updated_at,expected]] of boundaries.entries()) {
    const sha256 = sha(name)
    const url = 'https://homework-probe.spaceflag.site/api/homework/objects?' + new URLSearchParams({sha256,name})
    const sample = payload([...history,{name,updated_at,sha256,url,subject:'英语',size:3}])
    assert.equal(python[i],expected,name)
    assert.equal((await owner.query('SELECT homework_manifest.valid_manifest($1) AS valid',[sample])).rows[0].valid,expected,name)
  }
  const updateRace = await race(first.revision, added('a'), added('b'))
  const winning = await read()
  assert.deepEqual(winning.payload.files.slice(0,77), history)
  const changed = payload(history.map((row,i) => i ? row : {...row,size:5}))
  assert.equal((await write(handlers[0], winning.revision, changed)).status, 400)
  const lost = manifestHandler({syncKey:key, rpc:async(name,args) => {
    const result = await rpc(b)(name,args)
    if (!result.error) throw new Error('synthetic lost response')
    return result
  }})
  const desired = added('lost')
  assert.equal((await write(lost, winning.revision, desired)).status,503)
  const recovered = await read()
  assert.deepEqual(recovered.payload, desired)
  // Simulate the previous deployment's frozen Blob manifest. Reverting the
  // deployment now would regress the read pointer and revive a legacy writer.
  const oldDeployment = {payload:initial, acceptsUnconditionalPut:true}
  assert.notDeepEqual(oldDeployment.payload, recovered.payload)
  assert.equal(oldDeployment.acceptsUnconditionalPut, true)
  assert.equal((await write(handlers[0],recovered.revision, initial)).status,200)
  const restored = await read()
  assert.deepEqual(restored.payload,initial)
  assert.notEqual(restored.revision, first.revision)
  assert.equal((await call(handlers[0],'PUT', initial)).status,405)
  const saved = await owner.query('SELECT payload FROM homework_manifest.history ORDER BY revision')
  assert.deepEqual(saved.rows.map(r=>r.payload),[initial,winning.payload,desired,initial])
  await owner.query("UPDATE homework_manifest.caller_grant SET expires_at=clock_timestamp()-interval '1 second'")
  assert.equal((await cloudRpc(a)('homework_read_manifest')).error.code,'42501')
  assert.equal((await write(handlers[0],restored.revision,initial)).status,503)
  await owner.query("UPDATE homework_manifest.caller_grant SET expires_at=clock_timestamp()+interval '1 hour'")
  await owner.query('BEGIN')
  await owner.query('UPDATE homework_manifest.caller_grant SET revoked_at=clock_timestamp()')
  const pending = write(handlers[0],restored.revision,initial)
  let blocked = false
  try {
    for (let i=0; i<100 && !blocked; i++) {
      blocked = (await owner.query('SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked',[a.processID])).rows[0].blocked
      if (!blocked) await new Promise(resolve => setTimeout(resolve,10))
    }
  } finally { await owner.query('COMMIT') }
  assert.equal(blocked,true,'writer must wait on the pending revocation')
  assert.equal((await pending).status,503)
  assert.equal((await cloudRpc(a)('homework_read_manifest')).error.code,'42501')
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM homework_manifest.history')).rows[0].n,4)
  // Execute the operator renderer's exact single DO on a fresh database.
  await pg.createDatabase('renderer_fixture')
  const fresh = pg.getPgClient('renderer_fixture')
  await fresh.connect()
  clients.push(fresh)
  await fresh.query(`CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$`)
  const generated = JSON.parse(execFileSync('python3',['-B','-c',`
import json
from manual_backend import Backend
b=Backend(); statements=[]; b.sql=statements.append; b.preflight=lambda:'12345678901234567890'
b.migrate('12345678901234567890'); b.owned=lambda:True; b.require_free=lambda:None; b.cleanup_owned()
print(json.dumps(statements))
`],{env:{...process.env,PYTHONPATH:__dirname}}))
  await fresh.query(generated[0])
  assert.equal((await fresh.query('SELECT count(*)::int AS n FROM homework_manifest.run_owner')).rows[0].n,1)
  await assert.rejects(fresh.query(generated[0]),/test objects exist/)
  await fresh.query(generated[1])
  assert.equal((await fresh.query("SELECT to_regnamespace('homework_manifest') IS NULL AS absent")).rows[0].absent,true)

  await pg.createDatabase('production_fixture')
  const production = pg.getPgClient('production_fixture')
  await production.connect()
  clients.push(production)
  await production.query(`CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS text LANGUAGE sql STABLE AS
    $$ SELECT current_setting('request.jwt.claim.sub',true) $$`)
  await production.query(schema)
  await production.query(await fs.readFile(path.join(__dirname, 'production-identity.sql'), 'utf8'))
  await production.query('INSERT INTO homework_manifest.operator_grant(subject) VALUES ($1)',[subject])
  await production.query('SET ROLE anon')
  assert.equal((await production.query('SELECT public.homework_read_manifest() AS value')).rows[0].value,null)
  await assert.rejects(production.query('SELECT public.homework_operator_identity()'),{code:'42501'})
  await assert.rejects(production.query('SELECT public.homework_write_manifest(NULL,$1)',[initial]),{code:'42501'})
  await production.query('RESET ROLE')
  await production.query('SET ROLE authenticated')
  await production.query("SELECT set_config('request.jwt.claim.sub','wrong-operator',false)")
  await assert.rejects(production.query('SELECT public.homework_operator_identity()'),{code:'42501'})
  await production.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[subject])
  assert.equal((await production.query('SELECT public.homework_operator_identity() AS value')).rows[0].value,subject)
  assert.equal((await production.query('SELECT public.homework_write_manifest(NULL,$1) AS revision',[initial])).rows[0].revision,'1')
  await assert.rejects(production.query('SELECT * FROM homework_manifest.operator_grant'),{code:'42501'})
  await production.query('RESET ROLE')
  await production.query('SET ROLE anon')
  assert.deepEqual((await production.query('SELECT public.homework_read_manifest() AS value')).rows[0].value.payload,initial)
  await production.query('RESET ROLE')
  await production.query('UPDATE homework_manifest.operator_grant SET revoked_at=clock_timestamp()')
  await production.query('SET ROLE authenticated')
  await production.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[subject])
  await assert.rejects(production.query('SELECT public.homework_write_manifest(NULL,$1)',[initial]),{code:'42501'})

  await pg.createDatabase('baseline_fixture')
  const baseline = pg.getPgClient('baseline_fixture')
  await baseline.connect()
  clients.push(baseline)
  await baseline.query(schema)
  await baseline.query(await fs.readFile(path.join(__dirname, 'production-identity.sql'), 'utf8'))
  const seedSql = execFileSync('python3',['-B','-c',`
import json,sys
from baseline_seed import seed_sql
print(seed_sql(json.load(sys.stdin)))
`],{input:JSON.stringify(initial),env:{...process.env,PYTHONPATH:__dirname},encoding:'utf8'})
  await baseline.query(seedSql)
  assert.deepEqual((await baseline.query(`SELECT
    (SELECT count(*)::int FROM homework_manifest.history) AS history,
    (SELECT count(*)::int FROM homework_manifest.current_pointer) AS pointer`)).rows[0],{history:1,pointer:1})
  t.diagnostic(`first-create=${firstRace}, update=${updateRace}, committed revisions=${saved.rowCount}`)
})
