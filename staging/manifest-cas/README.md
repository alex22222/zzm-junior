# Manifest CAS — isolated PostgreSQL staging

This is an undeployed prototype. It is outside the active `cloud-functions/` tree and does not enable the Python live publisher or scheduling. Blob objects and static history remain in place. The staging handler replaces manifest PUT with authenticated PATCH; never route an unconditional write alongside it.

## Sanitized preflight

| Read-only command (`--json`) | Result |
| --- | --- |
| `makers whoami` / `makers workspace list` | Authenticated; current workspace `zone-3z9u871y18e4`, usable, China |
| `makers db quota --workspace zone-3z9u871y18e4` | `plan-free`, 0 used / 2 databases, 100 MB per database |
| `makers db list --workspace zone-3z9u871y18e4` | 0 databases |
| `makers db list --project-id makers-1wlt84ohr5ve --workspace zone-3z9u871y18e4` | 0 project databases |
| `makers project list --name zzm-homework-probe --workspace zone-3z9u871y18e4` | Upload project `makers-1wlt84ohr5ve`, domain `homework-probe.spaceflag.site` |
| `makers deployment list --project-id makers-1wlt84ohr5ve --workspace zone-3z9u871y18e4` | Two successful deployments: `dpoaocn73yed`, `dpy6rz83t1m1` |

[Official limits](https://pages.edgeone.ai/document/postgresql-management-and-limitations) state no charge during Beta. The [official database skill](https://github.com/TencentEdgeOne/edgeone-makers-tools/tree/main/skills/edgeone-makers-tools/references/makers-database) separately requires a one-time console application. The quota and list responses do not report the workspace's application/approval status. Free quota is verified; eligibility is not. Do not submit an application, create, bind, or deploy until a read-only console check or authoritative workspace evidence confirms approval and zero charge. No database or new deployment ID exists from this work.

## Local reproduction

In a disposable directory, install `embedded-postgres@18.4.0-beta.17`, then run `NODE_PATH=<temp>/node_modules node --test staging/manifest-cas/local-check.cjs`. The test starts a disposable PostgreSQL server, uses two independent writer connections, and checks both first creation and updates return one `200` and one `409`. It also tests SQL grants, rejected legacy PUT, rejected mutation of any historical row, a response lost after commit recovered by read, and rollback as a new revision. Expected history: four committed revisions and no conflict residue.

## Integration prerequisites

- Install the SQL as database owner in one reviewed migration; do not expose the tables via the Data API. Confirm the deployed Maker gateway maps the injected secret-key caller to the privileged role and rejects both anonymous and authenticated publishable-key callers. In the isolated function adapter, use `createClient(env.HOMEWORK_PG_URL, env.HOMEWORK_PG_SECRET_KEY)` from `@edgeone/makers-pg` with `makersRpc`, and a distinct server-side sync bearer key for PATCH. Use a non-public binding prefix. No secret is needed in either client or in a public response.
- Review the staging package and target before any approved single deploy. Public GET returns the original manifest shape; authenticated GET with `?revision=1` returns the CAS envelope. Seed the independently approved 77-row snapshot first, and verify every field. The SQL pins those full rows as a multiset; it does not attest that the seed was independently reviewed.
- Keep the publisher's live gate, same lock, rollback hold and signed host restrictions. For the HTTP adapter, after a lost/ambiguous acknowledgement re-read strongly; accept only the intended manifest at a different revision, otherwise stop without replay. Verify remote races and role permissions against the isolated deployment, plus one-write/retry-zero behavior on synthesized Blob data; keep existing isolated objects untouched. A test deployment or local green does not authorize any production change.

### Build and migration rehearsal

Run `node staging/manifest-cas/assemble.cjs <empty-manifest-cas-build-directory>` then `makers build --json` and `makers generate-routes --json` from that disposable directory. The assembly pins `@edgeone/makers-pg@0.0.2`, produces a package lock, copies existing Blob routes unchanged and replaces only the manifest route. Check the bundle contains the RPC and original Blob namespace, no `manifest/current` Blob pointer, and routes for `manifest`, `objects`, and `upload-grants` all reach `api-node`. The deployable staging entry is read-only by default; `HOMEWORK_MANIFEST_WRITES=staging-enabled` is a separate staging setting and not a production authorization. Run Python's adapter check with `PYTHONPATH=. python3 -B staging/manifest-cas/adapter_check.py`.

Install `schema.sql` as owner on an empty **approved** staging database, in one reviewed migration. Revoke/fence older writers and verify an independently approved 77-row seed before allowing conditional creation; no Blob migration or object re-upload is required. After deploy, confirm the gateway exposes the RPC, its `DATABASE_PT409`/`DATABASE_23505` conflict responses (normalized to `PT409`/`23505`) and response cardinality, role denial, no stale GET cache (including through the actual public URL), and that no old origin can serve an unconditional write. Deploying the new handler alone does not prove old deployment URLs or credentials are fenced.

### Rollback boundary

The staging SQL requires UTF-8 and validates new Blob names in NFC with at most 180 UTF-16 code units and ASCII case-insensitive `.pdf`, `.docx`, or `.txt` suffixes. This rule does not renormalize historical filenames: their exact stored rows (including duplicate multiplicities) must match in both directions. Calendar validation uses a deliberately narrower subset of Python `datetime.fromisoformat`: extended calendar dates, or extended times with seconds and optional microseconds and minute-precision offsets; basic dates, week dates, lowercase separators, other abbreviations, and extra fractional digits remain unsupported in staging. EdgeOne's PostgreSQL/Unicode version and supported timestamp repertoire must be verified before any enablement.

With a publisher hold in effect, roll back the manifest by CAS **within PostgreSQL**, writing the approved historical payload as a new revision; verify public read-back, history and disabled PUT. The local exercise models the earlier deployment as an independently stale Blob pointer with an unconditional writer: changing the active deployment to it would regress readers and reintroduce that writer. Do not do that. A cross-storage rollback would require independently fencing all old and new writers, checking the active store's current revision and full payload, seeding and verifying the fallback store, then switching to a verified read-only compatible handler with no legacy write route. That dual-store cutover cannot be proven by this local exercise or presumed safe within one staging deploy. If PostgreSQL is unavailable and there is no separately approved, verified fallback, keep writes paused and fail closed rather than serving an unverified/stale manifest. Any extra deployment, access-policy change, database provisioning, cross-storage cutover, or production action needs separate authorization.
