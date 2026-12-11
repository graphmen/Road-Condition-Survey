-- Self-hosted Supabase installs PostGIS in the extensions schema.
-- A missing schema in search_path is ignored, so this is safe on other servers too.
SET search_path TO public, extensions;

-- Enable PostGIS extension for spatial queries (LineString, Point, etc.)
CREATE EXTENSION IF NOT EXISTS postgis;

-- ---------------------------------------------------------
-- Cleanup Existing
-- ---------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 
        FROM pg_class c 
        JOIN pg_namespace n ON n.oid = c.relnamespace 
        WHERE c.relname = 'road_surveys'
    ) THEN
        IF EXISTS (
            SELECT 1 FROM pg_class c WHERE c.relname = 'road_surveys' AND c.relkind = 'v'
        ) THEN
            DROP VIEW road_surveys CASCADE;
        ELSE
            DROP TABLE road_surveys CASCADE;
        END IF;
    END IF;
END $$;

DROP TABLE IF EXISTS survey_sealed_roads CASCADE;
DROP TABLE IF EXISTS survey_gravel_roads CASCADE;
DROP TABLE IF EXISTS survey_earth_roads CASCADE;
DROP TABLE IF EXISTS survey_bridges CASCADE;
DROP TABLE IF EXISTS survey_footbridges CASCADE;
DROP TABLE IF EXISTS survey_rail_crossings CASCADE;
DROP TABLE IF EXISTS survey_tollgates CASCADE;
DROP TABLE IF EXISTS survey_laybys CASCADE;
DROP TABLE IF EXISTS survey_busstops CASCADE;
DROP TABLE IF EXISTS survey_junctions CASCADE;
DROP TABLE IF EXISTS survey_road_signs CASCADE;
DROP TABLE IF EXISTS survey_shelvets CASCADE;
DROP TABLE IF EXISTS survey_culverts CASCADE;
DROP TABLE IF EXISTS survey_piped_causeways CASCADE;
DROP TABLE IF EXISTS survey_drifts CASCADE;
DROP TABLE IF EXISTS survey_grids CASCADE;
DROP TABLE IF EXISTS survey_traffic_lights CASCADE;
DROP TABLE IF EXISTS survey_streetlights CASCADE;
DROP TABLE IF EXISTS survey_road_ruptures CASCADE;

-- ---------------------------------------------------------
-- Trigger Functions for Geometries
-- ---------------------------------------------------------
-- For Linear Assets (Sealed, Gravel, Earth Roads)
CREATE OR REPLACE FUNCTION update_road_segment_geom() 
RETURNS TRIGGER AS $$
DECLARE
    lat DOUBLE PRECISION;
    lng DOUBLE PRECISION;
    segment_json JSONB;
BEGIN
    -- 1. Parse and update geom_point from gps_point string
    IF NEW.gps_point IS NOT NULL AND NEW.gps_point <> '' THEN
        BEGIN
            lat := split_part(NEW.gps_point, ' ', 1)::DOUBLE PRECISION;
            lng := split_part(NEW.gps_point, ' ', 2)::DOUBLE PRECISION;
            NEW.geom_point := ST_SetSRID(ST_MakePoint(lng, lat), 4326);
        EXCEPTION WHEN OTHERS THEN
            NEW.geom_point := NULL;
        END;
    ELSE
        NEW.geom_point := NULL;
    END IF;

    -- 2. Parse and update geom_segment from segment_geojson.
    -- Cached rows store a GeoJSON Feature and coordinates with elevation.
    -- The column is a 2D LineString, so unwrap the feature and drop the Z value.
    IF NEW.segment_geojson IS NOT NULL AND NEW.segment_geojson <> '' THEN
        BEGIN
            segment_json := NEW.segment_geojson::jsonb;
            IF segment_json->>'type' = 'Feature' THEN
                segment_json := segment_json->'geometry';
            END IF;
            NEW.geom_segment := ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(segment_json::text), 4326));
        EXCEPTION WHEN OTHERS THEN
            BEGIN
                segment_json := NEW.raw_data->'road_segment_geojson';
                IF jsonb_typeof(segment_json) = 'string' THEN
                    segment_json := (segment_json #>> '{}')::jsonb;
                END IF;
                IF segment_json->>'type' = 'Feature' THEN
                    segment_json := segment_json->'geometry';
                END IF;
                NEW.geom_segment := ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(segment_json::text), 4326));
            EXCEPTION WHEN OTHERS THEN
                NEW.geom_segment := NULL;
            END;
        END;
    ELSE
        NEW.geom_segment := NULL;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- For Point Assets (Structures, Drainage, Lighting, Control, Amenities)
CREATE OR REPLACE FUNCTION update_point_asset_geom() 
RETURNS TRIGGER AS $$
DECLARE
    lat DOUBLE PRECISION;
    lng DOUBLE PRECISION;
BEGIN
    -- 1. Parse and update geom_point from gps_point string
    IF NEW.gps_point IS NOT NULL AND NEW.gps_point <> '' THEN
        BEGIN
            lat := split_part(NEW.gps_point, ' ', 1)::DOUBLE PRECISION;
            lng := split_part(NEW.gps_point, ' ', 2)::DOUBLE PRECISION;
            NEW.geom_point := ST_SetSRID(ST_MakePoint(lng, lat), 4326);
        EXCEPTION WHEN OTHERS THEN
            NEW.geom_point := NULL;
        END;
    ELSE
        NEW.geom_point := NULL;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------
-- 1. Sealed Roads (Linear)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_sealed_roads (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    road_condition TEXT,
    road_class TEXT,
    
    -- Linear Geometry Columns
    geom_segment GEOMETRY(LineString, 4326),
    segment_geojson TEXT,
    segment_length_m DOUBLE PRECISION,
    segment_point_count INTEGER,
    segment_avg_accuracy DOUBLE PRECISION,
    segment_start_time TEXT,
    segment_end_time TEXT,
    
    -- Specific fields
    paved_road_name TEXT,
    paved_road_class TEXT,
    paved_road_type TEXT,
    paved_road_condition TEXT,
    pothole_patches TEXT,
    road_name_002 TEXT,
    route_number_004 TEXT,
    road_class_002 TEXT,
    road_type TEXT,
    climate_region_001 TEXT,
    terrain_type_002 TEXT,
    datum_point_reference_description TEXT,
    authority_name_002 TEXT,
    number_of_lanes_per_carriageway INTEGER,
    road_length_km DOUBLE PRECISION,
    chainage_from_km_002 DOUBLE PRECISION,
    chainage_to_km_002 DOUBLE PRECISION,
    segment_length_km_002 DOUBLE PRECISION,
    road_width_m_002 DOUBLE PRECISION,
    shoulder_width_m DOUBLE PRECISION,
    drainage_type_002_001 TEXT,
    servitude_vegetation_001 TEXT,
    narrow_cracks_degree TEXT,
    wide_cracks_degree TEXT,
    pothole_patches_degree TEXT,
    rutting_degree TEXT,
    edge_breaks_degree TEXT,
    edge_drop_degree TEXT,
    drainage_001 TEXT,
    ravelling_degree TEXT,
    riding_quality_degree_001 TEXT,
    road_markings TEXT,
    road_studs TEXT,
    passability_002 TEXT,
    grid TEXT,
    year_constructed_to_sealed_standard INTEGER,
    last_surface_year INTEGER
);

-- ---------------------------------------------------------
-- 2. Gravel Roads (Linear)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_gravel_roads (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    road_condition TEXT,
    road_class TEXT,
    
    -- Linear Geometry Columns
    geom_segment GEOMETRY(LineString, 4326),
    segment_geojson TEXT,
    segment_length_m DOUBLE PRECISION,
    segment_point_count INTEGER,
    segment_avg_accuracy DOUBLE PRECISION,
    segment_start_time TEXT,
    segment_end_time TEXT,
    
    -- Specific fields
    gravel_road_name TEXT,
    gravel_road_class TEXT,
    gravel_thickness TEXT,
    gravel_condition TEXT,
    drainage_condition TEXT,
    road_name_gravel TEXT,
    route_number TEXT,
    road_length DOUBLE PRECISION,
    datum_point_description TEXT,
    road_class_raw TEXT,
    authority_name TEXT,
    servitude_vegetation TEXT,
    climate_region TEXT,
    terrain_type TEXT,
    chainage_from_km DOUBLE PRECISION,
    chainage_to_km DOUBLE PRECISION,
    segment_length_km DOUBLE PRECISION,
    road_width_m DOUBLE PRECISION,
    drainage_type TEXT,
    cross_section TEXT,
    gravel_thickness_mm TEXT,
    corrugations TEXT,
    riding_quality_degree TEXT,
    potholes_degree TEXT,
    passability TEXT,
    year_of_construction INTEGER,
    age_in_years INTEGER,
    last_year_of_re_gravelling INTEGER,
    drainage_condition_raw TEXT
);

-- ---------------------------------------------------------
-- 3. Earth Roads (Linear)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_earth_roads (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    road_condition TEXT,
    road_class TEXT,
    
    -- Linear Geometry Columns
    geom_segment GEOMETRY(LineString, 4326),
    segment_geojson TEXT,
    segment_length_m DOUBLE PRECISION,
    segment_point_count INTEGER,
    segment_avg_accuracy DOUBLE PRECISION,
    segment_start_time TEXT,
    segment_end_time TEXT,
    
    -- Specific fields
    earth_road_name TEXT,
    earth_road_class TEXT,
    earth_road_width DOUBLE PRECISION,
    earth_road_length DOUBLE PRECISION,
    earth_road_condition TEXT,
    earth_road_passability TEXT,
    earth_drainage_type TEXT,
    earth_drainage_condition TEXT,
    earth_terrain TEXT,
    earth_climate TEXT,
    earth_authority TEXT,
    earth_year_constructed INTEGER
);

-- ---------------------------------------------------------
-- 4. Bridges (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_bridges (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    bridge TEXT,
    bridge_crossing TEXT,
    bridge_type TEXT,
    bridge_bearing TEXT,
    bridge_joints TEXT,
    bearings_state TEXT,
    parapet TEXT,
    chemical_effect TEXT,
    vegetation_growth TEXT,
    drainage TEXT,
    bridge_condition TEXT
);

-- ---------------------------------------------------------
-- 5. Footbridges (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_footbridges (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    footbridge_name TEXT,
    footbridge_type TEXT,
    footbridge_condition TEXT,
    footbridge_width DOUBLE PRECISION,
    footbridge_span DOUBLE PRECISION,
    footbridge_material TEXT,
    footbridge_crossing TEXT
);

-- ---------------------------------------------------------
-- 6. Rail Crossings (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_rail_crossings (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    rail_crossing_name TEXT,
    rail_crossing_type TEXT,
    rail_crossing_condition TEXT,
    rail_crossing_control TEXT,
    rail_crossing_road_class TEXT
);

-- ---------------------------------------------------------
-- 7. Tollgates (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_tollgates (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    tollgate_name TEXT,
    tollgate_type TEXT,
    tollgate_condition TEXT,
    tollgate_lanes INTEGER,
    tollgate_operational TEXT
);

-- ---------------------------------------------------------
-- 8. Laybys (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_laybys (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    layby_condition TEXT,
    layby_surface TEXT,
    layby_length DOUBLE PRECISION,
    layby_drainage TEXT
);

-- ---------------------------------------------------------
-- 9. Busstops (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_busstops (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    busstop_type TEXT,
    busstop_condition TEXT,
    busstop_shelter TEXT,
    busstop_drainage TEXT
);

-- ---------------------------------------------------------
-- 10. Junctions (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_junctions (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    junction_type TEXT,
    junction_condition TEXT,
    junction_control TEXT,
    junction_road_markings TEXT,
    junction_signage TEXT,
    junction_has_filter_lanes TEXT,
    junction_filter_lanes JSONB
);

-- ---------------------------------------------------------
-- 11. Road Signs (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_road_signs (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    sign_name TEXT,
    sign_type TEXT,
    sign_condition TEXT,
    sign_sadc_compliant TEXT,
    sign_visibility TEXT
);

-- ---------------------------------------------------------
-- 12. Shelvets (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_shelvets (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    shelvets_type TEXT,
    shelvet_condition TEXT
);

-- ---------------------------------------------------------
-- 13. Culverts (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_culverts (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    culvet_class TEXT,
    culvet_type TEXT,
    culvet_serviceability TEXT
);

-- ---------------------------------------------------------
-- 14. Piped Causeways (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_piped_causeways (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    causeway_name TEXT,
    causeway_condition TEXT,
    causeway_pipe_material TEXT,
    causeway_pipe_diameter TEXT,
    causeway_drainage TEXT,
    causeway_serviceability TEXT
);

-- ---------------------------------------------------------
-- 15. Drifts (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_drifts (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    drift_name TEXT,
    drift_condition TEXT,
    drift_surface TEXT,
    drift_passability TEXT,
    drift_width DOUBLE PRECISION
);

-- ---------------------------------------------------------
-- 16. Grids (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_grids (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    grid_name TEXT,
    grid_condition TEXT,
    grid_material TEXT,
    grid_operational TEXT
);

-- ---------------------------------------------------------
-- 17. Traffic Lights (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_traffic_lights (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    traffic_lights_location TEXT,
    traffic_lights_condition TEXT,
    traffic_lights_operational TEXT,
    traffic_lights_type TEXT,
    traffic_lights_phases INTEGER
);

-- ---------------------------------------------------------
-- 18. Streetlights (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_streetlights (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    
    -- Specific fields
    streetlight_type TEXT,
    streetlight_condition TEXT,
    streetlight_power_source TEXT,
    streetlight_operational TEXT,
    streetlight_count INTEGER
);

-- ---------------------------------------------------------
-- 19. Catchpits (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_catchpits (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    road_condition TEXT,
    catchpit_condition TEXT
);

-- ---------------------------------------------------------
-- 20. Traffic Calming (Point)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_traffic_calming (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    road_condition TEXT,
    traffic_calming_type TEXT,
    traffic_calming_condition TEXT
);

-- ---------------------------------------------------------
-- 21. Road Ruptures (Point amenity)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_road_ruptures (
    survey_id TEXT PRIMARY KEY,
    asset_category TEXT,
    road_name TEXT,
    section_name TEXT,
    surveyor_name TEXT,
    survey_date TEXT,
    gps_point TEXT,
    image_sadc_compliant TEXT,
    photo TEXT,
    raw_data JSONB,
    source TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    geom_point GEOMETRY(Point, 4326),
    road_condition TEXT,
    rupture_kind TEXT,
    rupture_cause TEXT,
    rupture_detour TEXT,
    rupture_condition TEXT
);

-- Phase 2 sealed road columns (mobile parity)
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS surface_type TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS pothole_density TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS cycle_track TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS survey_side TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS survey_direction TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS drainage_lining TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS road_markings_visible TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS median_type TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage1_narrow_cracks TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage1_wide_cracks TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage1_pothole_patches TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage1_rutting TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage1_edge_breaks TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage1_edge_drop TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage1_ravelling TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage1_riding_quality TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage2_narrow_cracks TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage2_wide_cracks TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage2_pothole_patches TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage2_rutting TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage2_edge_breaks TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage2_edge_drop TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage2_ravelling TEXT;
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS carriage2_riding_quality TEXT;

ALTER TABLE survey_gravel_roads ADD COLUMN IF NOT EXISTS gravel_corrugations_severity TEXT;
ALTER TABLE survey_gravel_roads ADD COLUMN IF NOT EXISTS gravel_cross_section_severity TEXT;
ALTER TABLE survey_gravel_roads ADD COLUMN IF NOT EXISTS gravel_drainage_severity TEXT;
ALTER TABLE survey_gravel_roads ADD COLUMN IF NOT EXISTS gravel_potholes_severity TEXT;
ALTER TABLE survey_gravel_roads ADD COLUMN IF NOT EXISTS gravel_riding_severity TEXT;

-- Multi-photo JSONB column on all survey tables (mobile sends up to 6 road / 2 point photos)
ALTER TABLE survey_sealed_roads ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_gravel_roads ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_earth_roads ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_bridges ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_footbridges ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_rail_crossings ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_tollgates ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_laybys ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_busstops ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_junctions ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_junctions ADD COLUMN IF NOT EXISTS junction_has_filter_lanes TEXT;
ALTER TABLE survey_junctions ADD COLUMN IF NOT EXISTS junction_filter_lanes JSONB;
ALTER TABLE survey_road_signs ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_shelvets ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_culverts ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_piped_causeways ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_drifts ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_grids ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_traffic_lights ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_streetlights ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_catchpits ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_traffic_calming ADD COLUMN IF NOT EXISTS photos JSONB;
ALTER TABLE survey_road_ruptures ADD COLUMN IF NOT EXISTS photos JSONB;

-- ---------------------------------------------------------
-- Disable RLS to allow direct anonymous writes (matching previous table rules)
-- ---------------------------------------------------------
ALTER TABLE survey_sealed_roads DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_gravel_roads DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_earth_roads DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_bridges DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_footbridges DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_rail_crossings DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_tollgates DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_laybys DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_busstops DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_junctions DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_road_signs DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_shelvets DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_culverts DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_piped_causeways DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_drifts DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_grids DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_traffic_lights DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_streetlights DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_catchpits DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_traffic_calming DISABLE ROW LEVEL SECURITY;
ALTER TABLE survey_road_ruptures DISABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------
-- Create GIS Indices
-- ---------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_sealed_geom_point ON survey_sealed_roads USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_sealed_geom_segment ON survey_sealed_roads USING GIST (geom_segment);
CREATE INDEX IF NOT EXISTS idx_gravel_geom_point ON survey_gravel_roads USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_gravel_geom_segment ON survey_gravel_roads USING GIST (geom_segment);
CREATE INDEX IF NOT EXISTS idx_earth_geom_point ON survey_earth_roads USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_earth_geom_segment ON survey_earth_roads USING GIST (geom_segment);
CREATE INDEX IF NOT EXISTS idx_bridges_geom_point ON survey_bridges USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_footbridges_geom_point ON survey_footbridges USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_rail_crossings_geom_point ON survey_rail_crossings USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_tollgates_geom_point ON survey_tollgates USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_laybys_geom_point ON survey_laybys USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_busstops_geom_point ON survey_busstops USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_junctions_geom_point ON survey_junctions USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_road_signs_geom_point ON survey_road_signs USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_shelvets_geom_point ON survey_shelvets USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_culverts_geom_point ON survey_culverts USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_piped_causeways_geom_point ON survey_piped_causeways USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_drifts_geom_point ON survey_drifts USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_grids_geom_point ON survey_grids USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_traffic_lights_geom_point ON survey_traffic_lights USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_streetlights_geom_point ON survey_streetlights USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_catchpits_geom_point ON survey_catchpits USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_traffic_calming_geom_point ON survey_traffic_calming USING GIST (geom_point);
CREATE INDEX IF NOT EXISTS idx_road_ruptures_geom_point ON survey_road_ruptures USING GIST (geom_point);

-- ---------------------------------------------------------
-- Apply Triggers
-- ---------------------------------------------------------
CREATE OR REPLACE TRIGGER trigger_update_sealed_geom BEFORE INSERT OR UPDATE ON survey_sealed_roads FOR EACH ROW EXECUTE FUNCTION update_road_segment_geom();
CREATE OR REPLACE TRIGGER trigger_update_gravel_geom BEFORE INSERT OR UPDATE ON survey_gravel_roads FOR EACH ROW EXECUTE FUNCTION update_road_segment_geom();
CREATE OR REPLACE TRIGGER trigger_update_earth_geom BEFORE INSERT OR UPDATE ON survey_earth_roads FOR EACH ROW EXECUTE FUNCTION update_road_segment_geom();
CREATE OR REPLACE TRIGGER trigger_update_bridges_geom BEFORE INSERT OR UPDATE ON survey_bridges FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_footbridges_geom BEFORE INSERT OR UPDATE ON survey_footbridges FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_rail_crossings_geom BEFORE INSERT OR UPDATE ON survey_rail_crossings FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_tollgates_geom BEFORE INSERT OR UPDATE ON survey_tollgates FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_laybys_geom BEFORE INSERT OR UPDATE ON survey_laybys FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_busstops_geom BEFORE INSERT OR UPDATE ON survey_busstops FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_junctions_geom BEFORE INSERT OR UPDATE ON survey_junctions FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_road_signs_geom BEFORE INSERT OR UPDATE ON survey_road_signs FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_shelvets_geom BEFORE INSERT OR UPDATE ON survey_shelvets FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_culverts_geom BEFORE INSERT OR UPDATE ON survey_culverts FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_piped_causeways_geom BEFORE INSERT OR UPDATE ON survey_piped_causeways FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_drifts_geom BEFORE INSERT OR UPDATE ON survey_drifts FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_grids_geom BEFORE INSERT OR UPDATE ON survey_grids FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_traffic_lights_geom BEFORE INSERT OR UPDATE ON survey_traffic_lights FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_streetlights_geom BEFORE INSERT OR UPDATE ON survey_streetlights FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_catchpits_geom BEFORE INSERT OR UPDATE ON survey_catchpits FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_traffic_calming_geom BEFORE INSERT OR UPDATE ON survey_traffic_calming FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();
CREATE OR REPLACE TRIGGER trigger_update_road_ruptures_geom BEFORE INSERT OR UPDATE ON survey_road_ruptures FOR EACH ROW EXECUTE FUNCTION update_point_asset_geom();

-- ---------------------------------------------------------
-- Create Unified View for GET Compatibility
-- ---------------------------------------------------------
CREATE OR REPLACE VIEW road_surveys AS
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, segment_geojson, segment_length_m, segment_point_count, segment_avg_accuracy, segment_start_time, segment_end_time, road_condition, road_class, raw_data, source, created_at, geom_point, geom_segment FROM survey_sealed_roads
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, segment_geojson, segment_length_m, segment_point_count, segment_avg_accuracy, segment_start_time, segment_end_time, road_condition, road_class, raw_data, source, created_at, geom_point, geom_segment FROM survey_gravel_roads
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, segment_geojson, segment_length_m, segment_point_count, segment_avg_accuracy, segment_start_time, segment_end_time, road_condition, road_class, raw_data, source, created_at, geom_point, geom_segment FROM survey_earth_roads
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, bridge_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_bridges
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, footbridge_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_footbridges
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, rail_crossing_condition AS road_condition, rail_crossing_road_class AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_rail_crossings
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, tollgate_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_tollgates
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, layby_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_laybys
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, busstop_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_busstops
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, junction_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_junctions
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, sign_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_road_signs
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, shelvet_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_shelvets
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, culvet_serviceability AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_culverts
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, causeway_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_piped_causeways
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, drift_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_drifts
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, grid_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_grids
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, traffic_lights_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_traffic_lights
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, streetlight_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_streetlights
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, catchpit_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_catchpits
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, traffic_calming_condition AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_traffic_calming
UNION ALL
SELECT survey_id, asset_category, road_name, section_name, surveyor_name, survey_date, gps_point, photo, photos, NULL AS segment_geojson, NULL::DOUBLE PRECISION AS segment_length_m, NULL::INTEGER AS segment_point_count, NULL::DOUBLE PRECISION AS segment_avg_accuracy, NULL AS segment_start_time, NULL AS segment_end_time, COALESCE(rupture_condition, road_condition) AS road_condition, NULL AS road_class, raw_data, source, created_at, geom_point, NULL::GEOMETRY(LineString, 4326) AS geom_segment FROM survey_road_ruptures;

-- ---------------------------------------------------------
-- RBAC, User Profiles, Soft Deletes & Audit Logs
-- profiles, deletion_requests, and audit_logs are unused.
-- App accounts live in app_users, app_deletion_requests, and app_audit_logs.
-- These UUID tables are superseded. Do not drop or rename them.
-- ---------------------------------------------------------

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
        CREATE TYPE user_role AS ENUM (
            'master_admin',
            'ict_admin',
            'developer',
            'national_coordinator',
            'provincial_coordinator',
            'district_coordinator',
            'data_collector'
        );
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  phone_number VARCHAR(50),
  role user_role NOT NULL DEFAULT 'data_collector',
  province VARCHAR(100),
  district VARCHAR(100),
  created_by UUID REFERENCES profiles(id),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS deletion_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id VARCHAR(255) NOT NULL,
  table_name VARCHAR(100) NOT NULL,
  asset_category VARCHAR(50) NOT NULL,
  asset_name VARCHAR(255),
  requested_by UUID NOT NULL REFERENCES profiles(id),
  requested_by_name VARCHAR(255),
  assigned_approver_role user_role NOT NULL,
  assigned_approver_id UUID REFERENCES profiles(id),
  province VARCHAR(100),
  district VARCHAR(100),
  reason TEXT,
  status VARCHAR(50) NOT NULL DEFAULT 'pending', -- 'pending', 'approved', 'rejected'
  reviewed_by UUID REFERENCES profiles(id),
  reviewed_by_name VARCHAR(255),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES profiles(id),
  user_email VARCHAR(255),
  user_role user_role,
  action VARCHAR(100) NOT NULL,
  target_id VARCHAR(255),
  target_table VARCHAR(100),
  details JSONB,
  ip_address VARCHAR(45),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for RBAC & Scope Lookups
CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_province ON profiles(province);
CREATE INDEX IF NOT EXISTS idx_profiles_district ON profiles(district);
CREATE INDEX IF NOT EXISTS idx_deletion_requests_status ON deletion_requests(status);
CREATE INDEX IF NOT EXISTS idx_deletion_requests_approver ON deletion_requests(assigned_approver_role);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);

-- Same tables as backend/migrations/add_app_users.sql.
-- anon and authenticated have no access. service_role bypasses row level security.

CREATE TABLE IF NOT EXISTS app_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  username TEXT,
  full_name TEXT NOT NULL,
  phone_number TEXT,
  role user_role NOT NULL,
  province TEXT,
  district TEXT,
  created_by TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  is_super_admin BOOLEAN NOT NULL DEFAULT false,
  is_training_account BOOLEAN NOT NULL DEFAULT false,
  password_hash TEXT,
  last_login_at TIMESTAMPTZ,
  sessions_revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS app_users_email_lower_idx
  ON app_users (lower(email));

CREATE UNIQUE INDEX IF NOT EXISTS app_users_username_lower_idx
  ON app_users (lower(username))
  WHERE username IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS app_users_one_super_admin
  ON app_users (is_super_admin)
  WHERE is_super_admin;

CREATE OR REPLACE FUNCTION app_users_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER app_users_set_updated_at
  BEFORE UPDATE ON app_users
  FOR EACH ROW
  EXECUTE FUNCTION app_users_touch_updated_at();

CREATE TABLE IF NOT EXISTS app_deletion_requests (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  table_name TEXT NOT NULL,
  asset_category TEXT NOT NULL,
  asset_name TEXT,
  requested_by TEXT NOT NULL,
  requested_by_name TEXT,
  assigned_approver_role user_role NOT NULL,
  assigned_approver_id TEXT,
  province TEXT,
  district TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_by_name TEXT,
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_deletion_requests_status
  ON app_deletion_requests (status);

CREATE TABLE IF NOT EXISTS app_audit_logs (
  id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id TEXT,
  user_email TEXT,
  user_role TEXT,
  action TEXT NOT NULL,
  target_id TEXT,
  target_table TEXT,
  details JSONB,
  ip TEXT
);

CREATE INDEX IF NOT EXISTS idx_app_audit_logs_created_at
  ON app_audit_logs (created_at DESC);

ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE app_users FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE app_deletion_requests FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE app_audit_logs FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE app_users TO service_role;
GRANT ALL ON TABLE app_deletion_requests TO service_role;
GRANT ALL ON TABLE app_audit_logs TO service_role;

-- GPS accuracy per record (mirrors backend/migrations/add_gps_accuracy.sql)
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

-- Direct collector write and photo ownership. Grants are in docker/supabase/zz-03-grants.sql.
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

-- storage.objects is created by storage-api after the first database boot.
DO $policies$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE 'DROP POLICY IF EXISTS survey_photos_insert ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS survey_photos_update ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS survey_photos_select ON storage.objects';
  EXECUTE $sql$CREATE POLICY survey_photos_insert ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
      bucket_id = 'survey-photos'
      AND (current_setting('request.jwt.claims', true)::jsonb ->> 'scope') = 'collector_write'
      AND name ~ '^surveys/[A-Za-z0-9_-]{1,100}/[0-9]+\.(jpg|png|webp)$'
      AND public.can_write_survey(split_part(name, '/', 2))
    )$sql$;
  EXECUTE $sql$CREATE POLICY survey_photos_update ON storage.objects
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
    )$sql$;
  EXECUTE $sql$CREATE POLICY survey_photos_select ON storage.objects
    FOR SELECT TO authenticated
    USING (
      bucket_id = 'survey-photos'
      AND (current_setting('request.jwt.claims', true)::jsonb ->> 'scope') = 'collector_write'
      AND owner_id = (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
    )$sql$;
END
$policies$;

-- Reference lists, road network, and documents. Applied by backend/migrations/add_reference_data.sql.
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




-- Same table and function as backend/migrations/add_login_throttle.sql.

CREATE TABLE IF NOT EXISTS app_login_attempts (
  attempt_key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_until TIMESTAMPTZ
);

-- 5 wrong passwords within 15 minutes lock the key for 15 minutes.
-- Returns the lock end time, or NULL while the key is still allowed to try.
CREATE OR REPLACE FUNCTION record_login_failure(p_key TEXT)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  attempt app_login_attempts;
BEGIN
  INSERT INTO app_login_attempts AS a (attempt_key, failures, window_started_at)
  VALUES (p_key, 1, NOW())
  ON CONFLICT (attempt_key) DO UPDATE SET
    failures = CASE WHEN a.window_started_at < NOW() - INTERVAL '15 minutes' THEN 1 ELSE a.failures + 1 END,
    window_started_at = CASE WHEN a.window_started_at < NOW() - INTERVAL '15 minutes' THEN NOW() ELSE a.window_started_at END
  RETURNING * INTO attempt;

  IF attempt.failures >= 5 THEN
    UPDATE app_login_attempts
    SET failures = 0, window_started_at = NOW(), locked_until = NOW() + INTERVAL '15 minutes'
    WHERE attempt_key = p_key
    RETURNING locked_until INTO attempt.locked_until;
    RETURN attempt.locked_until;
  END IF;
  RETURN NULL;
END;
$$;

ALTER TABLE app_login_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE app_login_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE app_login_attempts TO service_role;
REVOKE ALL ON FUNCTION record_login_failure(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_login_failure(TEXT) TO service_role;
