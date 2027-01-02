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
