-- Additive migration: horizontal GPS accuracy (metres) of every survey record.
-- Points: accuracy of the fix the record was saved with.
-- Roads: average accuracy of the recorded line.
-- Safe to run more than once. Backfills from data already stored.

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'survey_sealed_roads', 'survey_gravel_roads', 'survey_earth_roads',
    'survey_bridges', 'survey_footbridges', 'survey_rail_crossings', 'survey_tollgates',
    'survey_laybys', 'survey_busstops', 'survey_junctions', 'survey_road_ruptures',
    'survey_road_signs', 'survey_shelvets', 'survey_culverts', 'survey_piped_causeways',
    'survey_drifts', 'survey_grids', 'survey_catchpits', 'survey_traffic_calming',
    'survey_traffic_lights', 'survey_streetlights'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS gps_accuracy_m DOUBLE PRECISION', t);

    -- Roads: use the recorded line average
    IF t IN ('survey_sealed_roads', 'survey_gravel_roads', 'survey_earth_roads') THEN
      EXECUTE format(
        'UPDATE %I SET gps_accuracy_m = segment_avg_accuracy
           WHERE gps_accuracy_m IS NULL AND segment_avg_accuracy > 0', t);
    END IF;

    -- Everything else (and roads without a line average): 4th value of "lat lng alt acc"
    EXECUTE format(
      $q$UPDATE %I
            SET gps_accuracy_m = split_part(regexp_replace(trim(gps_point), '\s+', ' ', 'g'), ' ', 4)::DOUBLE PRECISION
          WHERE gps_accuracy_m IS NULL
            AND gps_point ~ '^\s*\S+\s+\S+\s+\S+\s+[0-9]+(\.[0-9]+)?\s*$'$q$, t);
  END LOOP;
END $$;
