-- One geometry column per road layer so GeoServer draws the line, not the GPS point.
CREATE OR REPLACE VIEW gs_survey_sealed_roads AS
SELECT survey_id, asset_category, road_name, section_name, road_condition, road_class,
       geom_segment AS geom
FROM survey_sealed_roads
WHERE geom_segment IS NOT NULL;

CREATE OR REPLACE VIEW gs_survey_gravel_roads AS
SELECT survey_id, asset_category, road_name, section_name, road_condition, road_class,
       geom_segment AS geom
FROM survey_gravel_roads
WHERE geom_segment IS NOT NULL;

CREATE OR REPLACE VIEW gs_survey_earth_roads AS
SELECT survey_id, asset_category, road_name, section_name, road_condition, road_class,
       geom_segment AS geom
FROM survey_earth_roads
WHERE geom_segment IS NOT NULL;
