-- Direct collector write. Keep the category list in step with categoryToTable
-- in app/api/roads/route.ts.

CREATE OR REPLACE FUNCTION public.submit_survey(p_record jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  claims jsonb;
  sub text;
  jwt_role text;
  survey_key text;
  category text;
  target_table text;
  existing_category text;
  existing_user text;
  cleaned jsonb;
  raw jsonb;
  photo text;
  photos jsonb;
  photo_count integer := 0;
  photo_pattern text;
  insert_cols text;
  update_sets text;
BEGIN
  BEGIN
    claims := current_setting('request.jwt.claims', true)::jsonb;
  EXCEPTION WHEN OTHERS THEN
    claims := NULL;
  END;

  sub := NULLIF(btrim(claims ->> 'sub'), '');
  jwt_role := claims ->> 'role';
  -- SECURITY DEFINER makes current_user the owner. The JWT role is the caller.
  IF jwt_role IS DISTINCT FROM 'authenticated' OR sub IS NULL OR claims ->> 'scope' IS DISTINCT FROM 'collector_write' THEN
    RAISE EXCEPTION 'Sign in again to send surveys.' USING ERRCODE = '42501';
  END IF;

  IF p_record IS NULL OR jsonb_typeof(p_record) <> 'object' THEN
    RAISE EXCEPTION 'The survey could not be read.' USING ERRCODE = '22023';
  END IF;

  IF octet_length(p_record::text) > 1048576 THEN
    RAISE EXCEPTION 'This survey is too large. Send photos separately.' USING ERRCODE = '22023';
  END IF;

  survey_key := p_record ->> 'survey_id';
  IF survey_key IS NULL OR survey_key !~ '^[A-Za-z0-9_-]{1,100}$' THEN
    RAISE EXCEPTION 'The survey id can only use letters, numbers, _ or -.' USING ERRCODE = '22023';
  END IF;

  category := p_record ->> 'asset_category';
  target_table := CASE category
    WHEN 'sealed' THEN 'survey_sealed_roads'
    WHEN 'gravel' THEN 'survey_gravel_roads'
    WHEN 'earth' THEN 'survey_earth_roads'
    WHEN 'bridge' THEN 'survey_bridges'
    WHEN 'footbridge' THEN 'survey_footbridges'
    WHEN 'rail_crossing' THEN 'survey_rail_crossings'
    WHEN 'tollgate' THEN 'survey_tollgates'
    WHEN 'layby' THEN 'survey_laybys'
    WHEN 'busstop' THEN 'survey_busstops'
    WHEN 'junction' THEN 'survey_junctions'
    WHEN 'road_rupture' THEN 'survey_road_ruptures'
    WHEN 'sign' THEN 'survey_road_signs'
    WHEN 'shelvet' THEN 'survey_shelvets'
    WHEN 'culvert' THEN 'survey_culverts'
    WHEN 'piped_causeway' THEN 'survey_piped_causeways'
    WHEN 'drift' THEN 'survey_drifts'
    WHEN 'grid' THEN 'survey_grids'
    WHEN 'catchpit' THEN 'survey_catchpits'
    WHEN 'traffic_calming' THEN 'survey_traffic_calming'
    WHEN 'traffic_lights' THEN 'survey_traffic_lights'
    WHEN 'streetlight' THEN 'survey_streetlights'
    ELSE NULL
  END;
  IF target_table IS NULL THEN
    RAISE EXCEPTION 'That survey category is not recognised.' USING ERRCODE = '22023';
  END IF;

  photo_pattern := '^surveys/' || survey_key || '/[0-9]+\.(jpg|png|webp)$';
  photo := p_record ->> 'photo';
  IF photo IS NOT NULL AND btrim(photo) <> '' THEN
    IF photo !~ photo_pattern THEN
      RAISE EXCEPTION 'A photo must be stored for this survey.' USING ERRCODE = '22023';
    END IF;
    photo_count := 1;
  END IF;

  photos := p_record -> 'photos';
  IF photos IS NOT NULL AND jsonb_typeof(photos) <> 'null' THEN
    IF jsonb_typeof(photos) <> 'array' THEN
      RAISE EXCEPTION 'A photo must be stored for this survey.' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(photos) > 6 THEN
      RAISE EXCEPTION 'A survey can have at most 6 photos.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(photos) AS elem
      WHERE jsonb_typeof(elem) <> 'string' OR (elem #>> '{}') !~ photo_pattern
    ) THEN
      RAISE EXCEPTION 'A photo must be stored for this survey.' USING ERRCODE = '22023';
    END IF;
    IF photo_count = 1 AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(photos) AS item WHERE item = photo
    ) THEN
      photo_count := jsonb_array_length(photos) + 1;
    ELSE
      photo_count := GREATEST(photo_count, jsonb_array_length(photos));
    END IF;
    IF photo_count > 6 THEN
      RAISE EXCEPTION 'A survey can have at most 6 photos.' USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT road_surveys.asset_category, road_surveys.raw_data ->> 'user_id'
    INTO existing_category, existing_user
  FROM road_surveys
  WHERE road_surveys.survey_id = survey_key
  LIMIT 1;

  IF FOUND THEN
    IF existing_category IS DISTINCT FROM category THEN
      RAISE EXCEPTION 'This survey was saved under another category.' USING ERRCODE = '22023';
    END IF;
    -- A row with no recorded collector came from the dashboard or an old import: hands off.
    IF existing_user IS NULL OR btrim(existing_user) = '' OR existing_user IS DISTINCT FROM sub THEN
      RAISE EXCEPTION 'This survey was recorded by another collector.' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT COALESCE(jsonb_object_agg(entry.key, entry.value), '{}'::jsonb)
    INTO cleaned
  FROM jsonb_each(p_record) AS entry
  WHERE entry.key NOT IN ('created_at', 'updated_at', 'id')
    AND entry.key NOT LIKE 'geom%';

  raw := cleaned -> 'raw_data';
  IF raw IS NULL OR jsonb_typeof(raw) = 'null' THEN
    raw := '{}'::jsonb;
  ELSIF jsonb_typeof(raw) = 'string' THEN
    BEGIN
      raw := (raw #>> '{}')::jsonb;
    EXCEPTION WHEN OTHERS THEN
      raw := '{}'::jsonb;
    END;
    IF raw IS NULL OR jsonb_typeof(raw) <> 'object' THEN
      raw := '{}'::jsonb;
    END IF;
  ELSIF jsonb_typeof(raw) <> 'object' THEN
    raw := '{}'::jsonb;
  END IF;
  raw := jsonb_set(raw, '{user_id}', to_jsonb(sub), true);
  cleaned := jsonb_set(cleaned, '{raw_data}', raw, true);
  cleaned := jsonb_set(cleaned, '{source}', to_jsonb('mobile_app'::text), true);
  cleaned := jsonb_set(cleaned, '{survey_id}', to_jsonb(survey_key), true);
  cleaned := jsonb_set(cleaned, '{asset_category}', to_jsonb(category), true);

  SELECT string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position)
    INTO insert_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = target_table
    AND is_generated = 'NEVER'
    AND column_name NOT IN ('created_at', 'updated_at', 'id')
    AND column_name NOT LIKE 'geom%'
    AND cleaned ? column_name;

  -- Only the fields that were sent, so a re-sync keeps edits made to other columns.
  SELECT string_agg(format('%I = EXCLUDED.%I', column_name, column_name), ', ' ORDER BY ordinal_position)
    INTO update_sets
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = target_table
    AND is_generated = 'NEVER'
    AND column_name NOT IN ('survey_id', 'created_at', 'updated_at', 'id')
    AND column_name NOT LIKE 'geom%'
    AND cleaned ? column_name;

  IF insert_cols IS NULL OR update_sets IS NULL THEN
    RAISE EXCEPTION 'That survey category is not recognised.' USING ERRCODE = '22023';
  END IF;

  EXECUTE format(
    'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) ON CONFLICT (survey_id) DO UPDATE SET %s',
    target_table, insert_cols, insert_cols, target_table, update_sets
  ) USING cleaned;

  RETURN jsonb_build_object('success', true, 'id', survey_key);
END;
$fn$;

REVOKE ALL ON FUNCTION public.submit_survey(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_survey(jsonb) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
