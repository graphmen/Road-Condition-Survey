-- storage-api v1.33.5 writes JWT sub into storage.objects.owner_id (text).
-- The uuid owner column is set only when sub is a UUID, so collector ids stay in owner_id.

CREATE OR REPLACE FUNCTION public.can_write_survey(survey_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  claims jsonb;
  sub text;
  existing_user text;
BEGIN
  BEGIN
    claims := current_setting('request.jwt.claims', true)::jsonb;
  EXCEPTION WHEN OTHERS THEN
    RETURN false;
  END;

  sub := NULLIF(btrim(claims ->> 'sub'), '');
  IF sub IS NULL OR claims ->> 'scope' IS DISTINCT FROM 'collector_write' THEN
    RETURN false;
  END IF;
  IF survey_id IS NULL OR survey_id !~ '^[A-Za-z0-9_-]{1,100}$' THEN
    RETURN false;
  END IF;

  SELECT road_surveys.raw_data ->> 'user_id'
    INTO existing_user
  FROM road_surveys
  WHERE road_surveys.survey_id = can_write_survey.survey_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN true;
  END IF;
  RETURN existing_user = sub;
END;
$fn$;

REVOKE ALL ON FUNCTION public.can_write_survey(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_survey(text) TO authenticated, service_role;

DROP POLICY IF EXISTS survey_photos_insert ON storage.objects;
DROP POLICY IF EXISTS survey_photos_update ON storage.objects;
DROP POLICY IF EXISTS survey_photos_select ON storage.objects;

CREATE POLICY survey_photos_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'survey-photos'
    AND (current_setting('request.jwt.claims', true)::jsonb ->> 'scope') = 'collector_write'
    AND name ~ '^surveys/[A-Za-z0-9_-]{1,100}/[0-9]+\.(jpg|png|webp)$'
    AND public.can_write_survey(split_part(name, '/', 2))
  );

CREATE POLICY survey_photos_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'survey-photos'
    AND (current_setting('request.jwt.claims', true)::jsonb ->> 'scope') = 'collector_write'
    AND owner_id = (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
  )
  WITH CHECK (
    bucket_id = 'survey-photos'
    AND (current_setting('request.jwt.claims', true)::jsonb ->> 'scope') = 'collector_write'
    AND name ~ '^surveys/[A-Za-z0-9_-]{1,100}/[0-9]+\.(jpg|png|webp)$'
    AND public.can_write_survey(split_part(name, '/', 2))
    AND owner_id = (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
  );

CREATE POLICY survey_photos_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'survey-photos'
    AND (current_setting('request.jwt.claims', true)::jsonb ->> 'scope') = 'collector_write'
    AND owner_id = (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
  );
