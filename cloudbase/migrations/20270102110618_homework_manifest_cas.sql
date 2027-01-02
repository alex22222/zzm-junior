-- Dedicated test database only. Install as database owner, never as an API role.
DO $$ BEGIN
  IF current_setting('server_encoding') <> 'UTF8' THEN
    RAISE EXCEPTION 'manifest contract requires UTF8';
  END IF;
END $$;
CREATE SCHEMA homework_manifest;
REVOKE ALL ON SCHEMA homework_manifest FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE homework_manifest.history (
  revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payload jsonb NOT NULL
);
CREATE TABLE homework_manifest.current_pointer (
  singleton boolean PRIMARY KEY CHECK (singleton),
  revision bigint NOT NULL REFERENCES homework_manifest.history(revision)
);
REVOKE ALL ON ALL TABLES IN SCHEMA homework_manifest FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.homework_read_manifest() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT jsonb_build_object('revision', h.revision::text, 'payload', h.payload)
  FROM homework_manifest.current_pointer p JOIN homework_manifest.history h USING (revision)
  WHERE p.singleton
$$;
REVOKE ALL ON FUNCTION public.homework_read_manifest() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.homework_read_manifest() TO service_role;

CREATE FUNCTION homework_manifest.urlencode(value text, form boolean) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(string_agg(CASE
    WHEN b BETWEEN 48 AND 57 OR b BETWEEN 65 AND 90 OR b BETWEEN 97 AND 122
      OR position(chr(b) in (CASE WHEN form THEN '*-._' ELSE '!~*''()-._' END)) > 0 AND b <> 0
      THEN chr(b)
    WHEN form AND b = 32 THEN '+' ELSE '%' || upper(lpad(to_hex(b),2,'0')) END, '' ORDER BY i),'')
  FROM convert_to(value,'UTF8') AS bytes CROSS JOIN LATERAL generate_series(0,length(bytes)-1) i
  CROSS JOIN LATERAL (SELECT get_byte(bytes,i) AS b) byte
$$;

CREATE FUNCTION homework_manifest.valid_manifest(m jsonb) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE r jsonb; n text; s text; h text; u text; enc text; rows text[] := '{}'; counts jsonb;
BEGIN
  IF jsonb_typeof(m) IS DISTINCT FROM 'object' OR jsonb_typeof(m->'files') IS DISTINCT FROM 'array'
     OR jsonb_array_length(m->'files') NOT BETWEEN 77 AND 10000
     OR (m ? 'published_at' AND (jsonb_typeof(m->'published_at') <> 'string' OR NOT homework_manifest.valid_timestamp(m->>'published_at')))
     OR (m ? 'skipped_private_count' AND (jsonb_typeof(m->'skipped_private_count') <> 'number' OR m->>'skipped_private_count' !~ '^[0-9]{1,10}$'))
     OR (m ? 'last_sync' AND jsonb_typeof(m->'last_sync') NOT IN ('null','object'))
     OR m - ARRAY['files','counts','fingerprint','last_sync','published_at','skipped_private_count'] <> '{}' THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(m->'last_sync') = 'object' AND (
    NOT (m->'last_sync' ?& ARRAY['ok','dry_run','finished_at'])
    OR (m->'last_sync') - ARRAY['ok','dry_run','finished_at'] <> '{}'
    OR jsonb_typeof(m->'last_sync'->'ok') <> 'boolean' OR jsonb_typeof(m->'last_sync'->'dry_run') <> 'boolean'
    OR jsonb_typeof(m->'last_sync'->'finished_at') <> 'string' OR NOT homework_manifest.valid_timestamp(m->'last_sync'->>'finished_at')
  ) THEN RETURN false; END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(m->'files') LOOP
    IF jsonb_typeof(r) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    n := r->>'name'; s := r->>'subject'; h := r->>'sha256'; u := r->>'url';
    IF NOT r ?& ARRAY['name','subject','sha256','url','size','updated_at']
       OR r - ARRAY['name','subject','sha256','url','size','updated_at'] <> '{}'
       OR jsonb_typeof(r->'name') <> 'string' OR length(n) NOT BETWEEN 1 AND 180 OR left(n,1)='.'
       OR strpos(n,'/') > 0 OR strpos(n,':') > 0 OR strpos(n,chr(92)) > 0
       OR EXISTS (SELECT 1 FROM generate_series(1,length(n)) i WHERE ascii(substr(n,i,1)) < 32 OR ascii(substr(n,i,1)) = 127)
       OR s IS NULL OR s NOT IN ('数学','未分类','英语','语文')
       OR jsonb_typeof(r->'sha256') <> 'string' OR h !~ '^[a-f0-9]{64}$'
       OR jsonb_typeof(r->'size') <> 'number' OR r->>'size' !~ '^(0|[1-9][0-9]{0,14})$'
       OR jsonb_typeof(r->'updated_at') NOT IN ('null','string')
       OR NOT homework_manifest.valid_timestamp(r->>'updated_at')
       OR jsonb_typeof(r->'url') <> 'string' THEN RETURN false; END IF;
    enc := homework_manifest.urlencode(n,true);
    IF u <> 'https://alex22222.github.io/zzm-junior/homework/files/' || homework_manifest.urlencode(s,false) || '/' || homework_manifest.urlencode(n,false)
       AND ((u <> 'https://homework-probe.spaceflag.site/api/homework/objects?sha256=' || h || '&name=' || enc
            AND u <> 'https://learn.spaceflag.site/api/homework/objects?sha256=' || h || '&name=' || enc)
            OR n IS NOT NFC NORMALIZED
            OR length(n) + (SELECT count(*) FROM generate_series(1,length(n)) i WHERE ascii(substr(n,i,1)) > 65535) > 180
            OR translate(n,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz') !~ '\.(pdf|docx|txt)$'
            OR (r->>'size')::bigint NOT BETWEEN 1 AND 33554432) THEN RETURN false; END IF;
    rows := array_append(rows, '{"name": ' || to_json(n)::text || ', "sha256": ' || to_json(h)::text ||
      ', "subject": ' || to_json(s)::text || ', "updated_at": ' || (r->'updated_at')::text || ', "url": ' || to_json(u)::text || '}');
  END LOOP;
  SELECT jsonb_object_agg(subject, (SELECT count(*) FROM jsonb_array_elements(m->'files') f WHERE f->>'subject'=subject))
    INTO counts FROM unnest(ARRAY['数学','未分类','英语','语文']) subject;
  IF m->'counts' IS DISTINCT FROM counts OR jsonb_typeof(m->'fingerprint') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  SELECT '{"counts": {' || (SELECT string_agg(to_json(key)::text || ': ' || value, ', ' ORDER BY key COLLATE "C") FROM jsonb_each_text(counts)) ||
    '}, "files": [' || string_agg(to_json(row)::text, ', ' ORDER BY row COLLATE "C") || ']}' INTO enc FROM unnest(rows) row;
  RETURN m->>'fingerprint' = encode(sha256(convert_to(enc,'UTF8')),'hex');
END $$;

CREATE FUNCTION homework_manifest.valid_timestamp(value text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE parts text[];
BEGIN
  IF value IS NULL THEN RETURN true; END IF;
  parts := regexp_match(value, '^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[T ]([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,6})?(?:Z|[+-]([0-9]{2}):([0-9]{2}))?)?$');
  IF parts IS NULL THEN RETURN false; END IF;
  PERFORM make_date(parts[1]::int, parts[2]::int, parts[3]::int);
  RETURN coalesce(parts[4]::int,0) < 24 AND coalesce(parts[5]::int,0) < 60
     AND coalesce(parts[6]::int,0) < 60 AND coalesce(parts[7]::int,0) < 24 AND coalesce(parts[8]::int,0) < 60;
EXCEPTION WHEN datetime_field_overflow THEN RETURN false;
END $$;

CREATE FUNCTION public.homework_write_manifest(expected_revision text, manifest jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE current_revision bigint; next_revision bigint; baseline_history jsonb;
BEGIN
  IF expected_revision IS NOT NULL AND expected_revision !~ '^[1-9][0-9]{0,18}$' THEN
    RAISE EXCEPTION 'invalid revision' USING ERRCODE = '22023';
  END IF;
  IF homework_manifest.valid_manifest(manifest) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid manifest' USING ERRCODE = '22023';
  END IF;
  -- Database-local transaction lock also serializes the absent-pointer case.
  PERFORM pg_advisory_xact_lock(1446444365, 1);
  SELECT revision INTO current_revision FROM homework_manifest.current_pointer WHERE singleton;
  IF current_revision::text IS DISTINCT FROM expected_revision THEN
    RAISE EXCEPTION 'manifest revision conflict' USING ERRCODE = 'PT409';
  END IF;
  IF current_revision IS NULL THEN
    IF jsonb_array_length(manifest->'files') <> 77 OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(manifest->'files') row
      WHERE row->>'url' NOT LIKE 'https://alex22222.github.io/zzm-junior/homework/files/%'
    ) THEN
      RAISE EXCEPTION 'initial historical baseline must contain 77 rows' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT payload->'files' INTO STRICT baseline_history FROM homework_manifest.history ORDER BY revision LIMIT 1;
    IF EXISTS (
      WITH candidate_history AS (
        SELECT row FROM jsonb_array_elements(manifest->'files') AS candidate(row)
        WHERE starts_with(row->>'url','https://alex22222.github.io/zzm-junior/homework/files/')
      ), baseline AS (SELECT row FROM jsonb_array_elements(baseline_history) AS b(row))
      (SELECT row FROM baseline EXCEPT ALL SELECT row FROM candidate_history)
      UNION ALL
      (SELECT row FROM candidate_history EXCEPT ALL SELECT row FROM baseline)
    ) THEN
      RAISE EXCEPTION 'historical rows must match baseline exactly' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO homework_manifest.history(payload) VALUES (manifest) RETURNING revision INTO next_revision;
  INSERT INTO homework_manifest.current_pointer(singleton, revision) VALUES (true, next_revision)
  ON CONFLICT (singleton) DO UPDATE SET revision = EXCLUDED.revision;
  RETURN next_revision::text;
END
$$;
REVOKE ALL ON FUNCTION public.homework_write_manifest(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.homework_write_manifest(text, jsonb) TO service_role;

-- Production overlay for the reviewed base schema. Apply only in the approved environment.
CREATE TABLE homework_manifest.operator_grant (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  subject text COLLATE "C" NOT NULL UNIQUE CHECK (subject <> ''),
  revoked_at timestamptz
);
REVOKE ALL ON homework_manifest.operator_grant FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public.homework_read_manifest() SET SCHEMA homework_manifest;
ALTER FUNCTION public.homework_write_manifest(text, jsonb) SET SCHEMA homework_manifest;
REVOKE ALL ON FUNCTION homework_manifest.homework_read_manifest() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION homework_manifest.homework_write_manifest(text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION homework_manifest.require_operator() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE granted homework_manifest.operator_grant%ROWTYPE;
BEGIN
  SELECT * INTO granted FROM homework_manifest.operator_grant
    WHERE singleton AND subject = auth.uid() AND revoked_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'operator access denied' USING ERRCODE = '42501';
  END IF;
  RETURN granted.subject;
END
$$;
REVOKE ALL ON FUNCTION homework_manifest.require_operator() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.homework_read_manifest() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT homework_manifest.homework_read_manifest()
$$;

CREATE FUNCTION public.homework_write_manifest(expected_revision text, manifest jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(1446444365, 1);
  PERFORM homework_manifest.require_operator();
  RETURN homework_manifest.homework_write_manifest(expected_revision, manifest);
END
$$;

CREATE FUNCTION public.homework_operator_identity() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT homework_manifest.require_operator()
$$;

REVOKE ALL ON FUNCTION public.homework_read_manifest() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.homework_write_manifest(text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.homework_operator_identity() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.homework_read_manifest() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.homework_write_manifest(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.homework_operator_identity() TO authenticated;

-- An owner inserts exactly one reviewed CloudBase auth.uid() after migration:
-- INSERT INTO homework_manifest.operator_grant(subject) VALUES ('<reviewed-operator-uid>');
-- Offboarding: UPDATE homework_manifest.operator_grant SET revoked_at=clock_timestamp() WHERE singleton;
