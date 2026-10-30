-- Reference data the dashboard used to hard-code.
-- anon and authenticated have no access. service_role bypasses row level security.
-- GeoServer connects as postgres and can read ref_road_network.

CREATE TABLE IF NOT EXISTS ref_provinces (
  name TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ref_districts (
  province TEXT NOT NULL REFERENCES ref_provinces(name),
  name TEXT NOT NULL,
  PRIMARY KEY (province, name)
);

CREATE TABLE IF NOT EXISTS ref_places (
  name TEXT PRIMARY KEY,
  province TEXT NOT NULL,
  district TEXT NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ref_places_geom ON ref_places USING GIST (geom);

CREATE TABLE IF NOT EXISTS ref_highways (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  km DOUBLE PRECISION NOT NULL,
  geom GEOMETRY(LineString, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ref_highways_geom ON ref_highways USING GIST (geom);

CREATE TABLE IF NOT EXISTS ref_categories (
  key TEXT PRIMARY KEY,
  table_name TEXT NOT NULL,
  label TEXT NOT NULL,
  condition_column TEXT,
  name_column TEXT,
  geometry_kind TEXT NOT NULL CHECK (geometry_kind IN ('point', 'line')),
  sort_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ref_road_network (
  id BIGSERIAL PRIMARY KEY,
  feature_key TEXT NOT NULL UNIQUE,
  name TEXT,
  highway TEXT,
  oneway TEXT,
  geom GEOMETRY(LineString, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ref_road_network_geom ON ref_road_network USING GIST (geom);

CREATE TABLE IF NOT EXISTS app_documents (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('video', 'document')),
  title TEXT NOT NULL,
  description TEXT,
  url TEXT,
  category TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Province and district on survey rows, filled when a GPS point arrives without them.
DO $$
DECLARE
  survey_table text;
BEGIN
  FOREACH survey_table IN ARRAY ARRAY[
    'survey_sealed_roads', 'survey_gravel_roads', 'survey_earth_roads',
    'survey_bridges', 'survey_footbridges', 'survey_rail_crossings', 'survey_tollgates',
    'survey_laybys', 'survey_busstops', 'survey_junctions', 'survey_road_ruptures',
    'survey_road_signs', 'survey_shelvets', 'survey_culverts', 'survey_piped_causeways',
    'survey_drifts', 'survey_grids', 'survey_catchpits', 'survey_traffic_calming',
    'survey_traffic_lights', 'survey_streetlights'
  ]
  LOOP
    IF to_regclass('public.' || survey_table) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS province TEXT', survey_table);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS district TEXT', survey_table);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION fill_survey_location()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  parts text[];
  lat double precision;
  lng double precision;
  place_province text;
  place_district text;
BEGIN
  IF COALESCE(NEW.province, '') <> '' AND COALESCE(NEW.district, '') <> '' THEN
    RETURN NEW;
  END IF;
  IF NEW.gps_point IS NULL OR btrim(NEW.gps_point) = '' THEN
    RETURN NEW;
  END IF;
  parts := regexp_split_to_array(btrim(NEW.gps_point), '\s+');
  IF parts IS NULL OR array_length(parts, 1) < 2 THEN
    RETURN NEW;
  END IF;
  BEGIN
    lat := parts[1]::double precision;
    lng := parts[2]::double precision;
  EXCEPTION WHEN others THEN
    RETURN NEW;
  END;
  IF lat IS NULL OR lng IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT p.province, p.district
    INTO place_province, place_district
  FROM ref_places p
  ORDER BY p.geom::geography <-> ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography
  LIMIT 1;

  IF place_province IS NOT NULL THEN
    IF COALESCE(NEW.province, '') = '' THEN
      NEW.province := place_province;
    END IF;
    IF COALESCE(NEW.district, '') = '' THEN
      NEW.district := place_district;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Nearest corridor within 500 km. The old TypeScript matcher always picked the nearest line and had no cutoff.
CREATE OR REPLACE FUNCTION highway_for_point(p_lat double precision, p_lng double precision)
RETURNS TABLE(id text, name text, distance_m double precision)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT h.id, h.name,
         ST_Distance(h.geom::geography, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography) AS distance_m
  FROM ref_highways h
  WHERE ST_DWithin(
    h.geom::geography,
    ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography,
    500000
  )
  ORDER BY h.geom::geography <-> ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography
  LIMIT 1;
$$;

DO $$
DECLARE
  survey_table text;
BEGIN
  FOREACH survey_table IN ARRAY ARRAY[
    'survey_sealed_roads', 'survey_gravel_roads', 'survey_earth_roads',
    'survey_bridges', 'survey_footbridges', 'survey_rail_crossings', 'survey_tollgates',
    'survey_laybys', 'survey_busstops', 'survey_junctions', 'survey_road_ruptures',
    'survey_road_signs', 'survey_shelvets', 'survey_culverts', 'survey_piped_causeways',
    'survey_drifts', 'survey_grids', 'survey_catchpits', 'survey_traffic_calming',
    'survey_traffic_lights', 'survey_streetlights'
  ]
  LOOP
    IF to_regclass('public.' || survey_table) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS fill_survey_location_trg ON %I', survey_table);
    EXECUTE format(
      'CREATE TRIGGER fill_survey_location_trg BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION fill_survey_location()',
      survey_table
    );
  END LOOP;
END $$;

ALTER TABLE ref_provinces ENABLE ROW LEVEL SECURITY;
ALTER TABLE ref_districts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ref_places ENABLE ROW LEVEL SECURITY;
ALTER TABLE ref_highways ENABLE ROW LEVEL SECURITY;
ALTER TABLE ref_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE ref_road_network ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_documents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE ref_provinces FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE ref_districts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE ref_places FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE ref_highways FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE ref_categories FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE ref_road_network FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE app_documents FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE ref_provinces TO service_role;
GRANT ALL ON TABLE ref_districts TO service_role;
GRANT ALL ON TABLE ref_places TO service_role;
GRANT ALL ON TABLE ref_highways TO service_role;
GRANT ALL ON TABLE ref_categories TO service_role;
GRANT ALL ON TABLE ref_road_network TO service_role;
GRANT ALL ON TABLE app_documents TO service_role;
GRANT USAGE, SELECT ON SEQUENCE ref_road_network_id_seq TO service_role;

REVOKE ALL ON FUNCTION fill_survey_location() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION highway_for_point(double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION highway_for_point(double precision, double precision) TO service_role;

NOTIFY pgrst, 'reload schema';
