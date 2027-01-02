-- Optional CloudBase staging overlay; run after schema.sql in one owner transaction.
CREATE TABLE homework_manifest.caller_grant (
  singleton boolean PRIMARY KEY CHECK (singleton),
  subject text COLLATE "C" NOT NULL CHECK (subject <> ''),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (isfinite(expires_at))
);
REVOKE ALL ON homework_manifest.caller_grant FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public.homework_read_manifest() SET SCHEMA homework_manifest;
ALTER FUNCTION public.homework_write_manifest(text, jsonb) SET SCHEMA homework_manifest;
REVOKE ALL ON FUNCTION homework_manifest.homework_read_manifest() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION homework_manifest.homework_write_manifest(text,jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION homework_manifest.require_caller() RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE granted homework_manifest.caller_grant%ROWTYPE;
BEGIN
  SELECT * INTO granted FROM homework_manifest.caller_grant WHERE singleton AND subject = auth.uid() FOR SHARE;
  IF NOT FOUND OR granted.revoked_at IS NOT NULL OR granted.expires_at <= clock_timestamp()
     OR granted.expires_at > clock_timestamp() + interval '2 hours' THEN
    RAISE EXCEPTION 'manifest access denied' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION homework_manifest.require_caller() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.homework_read_manifest() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM homework_manifest.require_caller();
  RETURN homework_manifest.homework_read_manifest();
END $$;

CREATE FUNCTION public.homework_write_manifest(expected_revision text, manifest jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- Wait for earlier writers before checking expiry; retain the grant row lock
  -- through commit so revocation and the authorized write are ordered.
  PERFORM pg_advisory_xact_lock(1446444365, 1);
  PERFORM homework_manifest.require_caller();
  RETURN homework_manifest.homework_write_manifest(expected_revision, manifest);
END $$;
REVOKE ALL ON FUNCTION public.homework_read_manifest() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.homework_write_manifest(text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.homework_read_manifest(), public.homework_write_manifest(text,jsonb) TO authenticated;
