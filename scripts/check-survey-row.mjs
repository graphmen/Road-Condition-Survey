import assert from "node:assert/strict";
import { categoryToTable, mapDraftToSupabaseTable, normaliseRecord } from "../lib/surveyRow.ts";

const fixtures = {
  "sealed": {
    "id": "row-sealed",
    "asset_category": "sealed",
    "road_name": "sealed road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "photos": [
      "surveys/row-sealed/1.jpg",
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg="
    ],
    "photo": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=",
    "road_segment_geojson": "{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}",
    "road_segment_length_m": 900,
    "road_segment_point_count": 5,
    "road_segment_avg_accuracy_m": 3.8,
    "road_segment_start_time": "2026-10-29T08:00:00.000Z",
    "road_segment_end_time": "2026-10-29T08:10:00.000Z",
    "road_segment_surveys": [
      {
        "vegetation": "grass",
        "chainage_from_km": 0,
        "chainage_to_km": 0.4,
        "survey_notes": "first",
        "attrs": {
          "surface_type": "asphalt",
          "raw_data": {
            "drop": true
          },
          "photo": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg="
        },
        "photos": [
          "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg="
        ],
        "geometry": {
          "length_m": 400,
          "point_count": 3,
          "geojson": "{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}",
          "start_time": "2026-10-29T08:00:00.000Z",
          "end_time": "2026-10-29T08:05:00.000Z",
          "avg_accuracy_m": 3.5,
          "points": [
            {
              "lat": -17.83,
              "lng": 31.05
            }
          ]
        }
      },
      {
        "vegetation": "none",
        "chainage_from_km": 0.4,
        "chainage_to_km": 0.9,
        "survey_notes": "second",
        "attrs": {
          "riding_quality_degree_001": "fair"
        },
        "photos": [],
        "geometry": {
          "length_m": 500,
          "point_count": 2,
          "geojson": "{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}",
          "start_time": "2026-10-29T08:06:00.000Z",
          "end_time": "2026-10-29T08:10:00.000Z",
          "avg_accuracy_m": 4
        }
      }
    ],
    "paved_road_condition": "fair",
    "paved_road_class": "primary",
    "number_of_lanes_per_carriageway": "2",
    "chainage_from_km": 1.2,
    "chainage_to_km": 2.1
  },
  "gravel": {
    "id": "row-gravel",
    "asset_category": "gravel",
    "road_name": "gravel road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "gravel_condition": "fair",
    "gravel_road_class": "secondary",
    "road_segment_geojson": "{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}",
    "road_length": "12",
    "photos": [
      "surveys/row-gravel/1.jpg"
    ]
  },
  "earth": {
    "id": "row-earth",
    "asset_category": "earth",
    "road_name": "earth road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "earth_road_condition": "poor",
    "earth_road_class": "tertiary",
    "earth_road_width": "6",
    "road_segment_geojson": "{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}",
    "chainage_from_km": 0,
    "chainage_to_km": 1
  },
  "bridge": {
    "id": "row-bridge",
    "asset_category": "bridge",
    "road_name": "bridge road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "bridge": "Mukuvisi",
    "bridge_condition": "fair",
    "raw_data": {
      "Bridge_Photo": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg="
    }
  },
  "footbridge": {
    "id": "row-footbridge",
    "asset_category": "footbridge",
    "road_name": "footbridge road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "footbridge_name": "School",
    "footbridge_width": "1.5"
  },
  "rail_crossing": {
    "id": "row-rail",
    "asset_category": "rail_crossing",
    "road_name": "rail_crossing road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "rail_crossing_name": "NRZ",
    "rail_crossing_condition": "poor"
  },
  "tollgate": {
    "id": "row-toll",
    "asset_category": "tollgate",
    "road_name": "tollgate road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "tollgate_name": "Skyline",
    "tollgate_lanes": "4"
  },
  "layby": {
    "id": "row-layby",
    "asset_category": "layby",
    "road_name": "layby road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "layby_condition": "good",
    "layby_length": "40"
  },
  "busstop": {
    "id": "row-bus",
    "asset_category": "busstop",
    "road_name": "busstop road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "busstop_type": "shelter",
    "busstop_condition": "fair"
  },
  "junction": {
    "id": "row-junction",
    "asset_category": "junction",
    "road_name": "junction road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "junction_type": "T",
    "junction_has_filter_lanes": "yes",
    "junction_filter_lanes": [
      "left"
    ]
  },
  "road_rupture": {
    "id": "row-rupture",
    "asset_category": "road_rupture",
    "road_name": "road_rupture road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "rupture_kind": "under_construction",
    "rupture_condition": "poor"
  },
  "sign": {
    "id": "row-sign",
    "asset_category": "sign",
    "road_name": "sign road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "group/sign_name": "Stop",
    "sign_type": "stop",
    "sign_condition": "good",
    "photos": [
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=",
      "surveys/row-sign/2.jpg"
    ],
    "gps_accuracy_m": 2.5
  },
  "shelvet": {
    "id": "row-shelvet",
    "asset_category": "shelvet",
    "road_name": "shelvet road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "shelvets_type": "box",
    "shelvet_condition": "fair"
  },
  "culvert": {
    "id": "row-culvert",
    "asset_category": "culvert",
    "road_name": "culvert road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "culvet_class": "major",
    "culvet_serviceability": "good"
  },
  "piped_causeway": {
    "id": "row-causeway",
    "asset_category": "piped_causeway",
    "road_name": "piped_causeway road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "causeway_name": "Stream",
    "causeway_condition": "fair"
  },
  "drift": {
    "id": "row-drift",
    "asset_category": "drift",
    "road_name": "drift road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "drift_name": "River",
    "drift_width": "8"
  },
  "grid": {
    "id": "row-grid",
    "asset_category": "grid",
    "road_name": "grid road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "grid_name": "Cattle",
    "grid_condition": "good"
  },
  "catchpit": {
    "id": "row-catchpit",
    "asset_category": "catchpit",
    "road_name": "catchpit road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "catchpit_condition": "poor"
  },
  "traffic_calming": {
    "id": "row-calming",
    "asset_category": "traffic_calming",
    "road_name": "traffic_calming road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "traffic_calming_type": "hump",
    "traffic_calming_condition": "fair"
  },
  "traffic_lights": {
    "id": "row-lights",
    "asset_category": "traffic_lights",
    "road_name": "traffic_lights road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "traffic_lights_location": "CBD",
    "traffic_lights_phases": "3"
  },
  "streetlight": {
    "id": "row-light",
    "asset_category": "streetlight",
    "road_name": "streetlight road",
    "section_name": "Section A",
    "surveyor_name": "Training",
    "survey_date": "2026-10-29",
    "gps": "-17.8292 31.0522 1400 4.2",
    "image_SADC_compliant": "yes",
    "source": "mobile_app",
    "user_id": "usr-training-1",
    "streetlight_type": "led",
    "streetlight_count": "2"
  }
};

const expected = {"sealed":{"survey_id":"row-sealed","asset_category":"sealed","road_name":"sealed road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":"surveys/row-sealed/1.jpg","photos":["surveys/row-sealed/1.jpg","data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg="],"raw_data":{"id":"row-sealed","asset_category":"sealed","road_name":"sealed road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","road_segment_surveys":[{"vegetation":"grass","chainage_from_km":0,"chainage_to_km":0.4,"survey_notes":"first","attrs":{"surface_type":"asphalt"},"photo_count":1,"geometry":{"length_m":400,"point_count":3,"geojson":"{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}","start_time":"2026-10-29T08:00:00.000Z","end_time":"2026-10-29T08:05:00.000Z","avg_accuracy_m":3.5}},{"vegetation":"none","chainage_from_km":0.4,"chainage_to_km":0.9,"survey_notes":"second","attrs":{"riding_quality_degree_001":"fair"},"photo_count":0,"geometry":{"length_m":500,"point_count":2,"geojson":"{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}","start_time":"2026-10-29T08:06:00.000Z","end_time":"2026-10-29T08:10:00.000Z","avg_accuracy_m":4}}],"paved_road_condition":"fair","paved_road_class":"primary","number_of_lanes_per_carriageway":"2","chainage_from_km":1.2,"chainage_to_km":2.1,"_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare","_allPhotos":["surveys/row-sealed/1.jpg","data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg="]},"source":"mobile_app","gps_accuracy_m":3.8,"segment_geojson":"{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}","segment_length_m":900,"segment_point_count":5,"segment_avg_accuracy":3.8,"segment_start_time":"2026-10-29T08:00:00.000Z","segment_end_time":"2026-10-29T08:10:00.000Z","road_condition":"fair","road_class":"primary","paved_road_name":null,"paved_road_class":"primary","paved_road_type":null,"paved_road_condition":"fair","pothole_patches":null,"road_name_002":null,"route_number_004":null,"road_class_002":null,"road_type":null,"climate_region_001":null,"terrain_type_002":null,"datum_point_reference_description":null,"authority_name_002":null,"number_of_lanes_per_carriageway":2,"road_length_km":null,"chainage_from_km_002":1.2,"chainage_to_km_002":2.1,"segment_length_km_002":null,"road_width_m_002":null,"shoulder_width_m":null,"drainage_type_002_001":null,"servitude_vegetation_001":null,"narrow_cracks_degree":null,"wide_cracks_degree":null,"pothole_patches_degree":null,"rutting_degree":null,"edge_breaks_degree":null,"edge_drop_degree":null,"drainage_001":null,"ravelling_degree":null,"riding_quality_degree_001":null,"road_markings":null,"road_studs":null,"passability_002":null,"grid":null,"year_constructed_to_sealed_standard":null,"last_surface_year":null,"surface_type":null,"pothole_density":null,"cycle_track":null,"survey_side":null,"survey_direction":null,"drainage_lining":null,"road_markings_visible":null,"median_type":null,"carriage1_narrow_cracks":null,"carriage1_wide_cracks":null,"carriage1_pothole_patches":null,"carriage1_rutting":null,"carriage1_edge_breaks":null,"carriage1_edge_drop":null,"carriage1_ravelling":null,"carriage1_riding_quality":null,"carriage2_narrow_cracks":null,"carriage2_wide_cracks":null,"carriage2_pothole_patches":null,"carriage2_rutting":null,"carriage2_edge_breaks":null,"carriage2_edge_drop":null,"carriage2_ravelling":null,"carriage2_riding_quality":null},"gravel":{"survey_id":"row-gravel","asset_category":"gravel","road_name":"gravel road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":"surveys/row-gravel/1.jpg","photos":["surveys/row-gravel/1.jpg"],"raw_data":{"id":"row-gravel","asset_category":"gravel","road_name":"gravel road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","gravel_condition":"fair","gravel_road_class":"secondary","road_length":"12","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare","_allPhotos":["surveys/row-gravel/1.jpg"]},"source":"mobile_app","gps_accuracy_m":4.2,"segment_geojson":"{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}","segment_length_m":null,"segment_point_count":null,"segment_avg_accuracy":null,"segment_start_time":null,"segment_end_time":null,"road_condition":"fair","road_class":"secondary","gravel_road_name":null,"gravel_road_class":"secondary","gravel_thickness":null,"gravel_condition":"fair","drainage_condition":null,"road_name_gravel":null,"route_number":null,"road_length":12,"datum_point_description":null,"road_class_raw":null,"authority_name":null,"servitude_vegetation":null,"climate_region":null,"terrain_type":null,"chainage_from_km":null,"chainage_to_km":null,"segment_length_km":null,"road_width_m":null,"drainage_type":null,"cross_section":null,"gravel_thickness_mm":null,"corrugations":null,"riding_quality_degree":null,"potholes_degree":null,"passability":null,"year_of_construction":null,"age_in_years":null,"last_year_of_re_gravelling":null,"drainage_condition_raw":null,"gravel_corrugations_severity":null,"gravel_cross_section_severity":null,"gravel_drainage_severity":null,"gravel_potholes_severity":null,"gravel_riding_severity":null},"earth":{"survey_id":"row-earth","asset_category":"earth","road_name":"earth road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.84 31.06","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-earth","asset_category":"earth","road_name":"earth road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","earth_road_condition":"poor","earth_road_class":"tertiary","earth_road_width":"6","chainage_from_km":0,"chainage_to_km":1,"_geolocation":[-17.84,31.06],"gps":"-17.84 31.06","province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":null,"segment_geojson":"{\"type\":\"LineString\",\"coordinates\":[[31.05,-17.83],[31.06,-17.84],[31.07,-17.84]]}","segment_length_m":null,"segment_point_count":null,"segment_avg_accuracy":null,"segment_start_time":null,"segment_end_time":null,"road_condition":"poor","road_class":"tertiary","earth_road_name":null,"earth_road_class":"tertiary","earth_road_width":6,"earth_road_length":null,"earth_road_condition":"poor","earth_road_passability":null,"earth_drainage_type":null,"earth_drainage_condition":null,"earth_terrain":null,"earth_climate":null,"earth_authority":null,"earth_year_constructed":null,"chainage_from_km":0,"chainage_to_km":1},"bridge":{"survey_id":"row-bridge","asset_category":"bridge","road_name":"bridge road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":"data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=","photos":["data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg="],"raw_data":{"Bridge_Photo":"data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=","id":"row-bridge","asset_category":"bridge","road_name":"bridge road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","bridge":"Mukuvisi","bridge_condition":"fair","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare","_allPhotos":["data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg="]},"source":"mobile_app","gps_accuracy_m":4.2,"bridge":"Mukuvisi","bridge_crossing":null,"bridge_type":null,"bridge_bearing":null,"bridge_joints":null,"bearings_state":null,"parapet":null,"chemical_effect":null,"vegetation_growth":null,"drainage":null,"bridge_condition":"fair"},"footbridge":{"survey_id":"row-footbridge","asset_category":"footbridge","road_name":"footbridge road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-footbridge","asset_category":"footbridge","road_name":"footbridge road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","footbridge_name":"School","footbridge_width":"1.5","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"footbridge_name":"School","footbridge_type":null,"footbridge_condition":null,"footbridge_width":1.5,"footbridge_span":null,"footbridge_material":null,"footbridge_crossing":null},"rail_crossing":{"survey_id":"row-rail","asset_category":"rail_crossing","road_name":"rail_crossing road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-rail","asset_category":"rail_crossing","road_name":"rail_crossing road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","rail_crossing_name":"NRZ","rail_crossing_condition":"poor","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"rail_crossing_name":"NRZ","rail_crossing_type":null,"rail_crossing_condition":"poor","rail_crossing_control":null,"rail_crossing_road_class":null},"tollgate":{"survey_id":"row-toll","asset_category":"tollgate","road_name":"tollgate road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-toll","asset_category":"tollgate","road_name":"tollgate road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","tollgate_name":"Skyline","tollgate_lanes":"4","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"tollgate_name":"Skyline","tollgate_type":null,"tollgate_condition":null,"tollgate_lanes":4,"tollgate_operational":null},"layby":{"survey_id":"row-layby","asset_category":"layby","road_name":"layby road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-layby","asset_category":"layby","road_name":"layby road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","layby_condition":"good","layby_length":"40","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"layby_condition":"good","layby_surface":null,"layby_length":40,"layby_drainage":null},"busstop":{"survey_id":"row-bus","asset_category":"busstop","road_name":"busstop road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-bus","asset_category":"busstop","road_name":"busstop road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","busstop_type":"shelter","busstop_condition":"fair","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"busstop_type":"shelter","busstop_condition":"fair","busstop_shelter":null,"busstop_drainage":null},"junction":{"survey_id":"row-junction","asset_category":"junction","road_name":"junction road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-junction","asset_category":"junction","road_name":"junction road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","junction_type":"T","junction_has_filter_lanes":"yes","junction_filter_lanes":["left"],"_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"junction_type":"T","junction_condition":null,"junction_control":null,"junction_road_markings":null,"junction_signage":null,"junction_has_filter_lanes":"yes","junction_filter_lanes":["left"]},"road_rupture":{"survey_id":"row-rupture","asset_category":"road_rupture","road_name":"road_rupture road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-rupture","asset_category":"road_rupture","road_name":"road_rupture road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","rupture_kind":"under_construction","rupture_condition":"poor","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"rupture_kind":"under_construction","rupture_cause":null,"rupture_detour":null,"rupture_condition":"poor","road_condition":"under_construction"},"sign":{"survey_id":"row-sign","asset_category":"sign","road_name":"sign road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":"data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=","photos":["data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=","surveys/row-sign/2.jpg"],"raw_data":{"id":"row-sign","asset_category":"sign","road_name":"sign road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","group/sign_name":"Stop","sign_name":"Stop","sign_type":"stop","sign_condition":"good","gps_accuracy_m":2.5,"_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare","_allPhotos":["data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=","surveys/row-sign/2.jpg"]},"source":"mobile_app","gps_accuracy_m":2.5,"sign_name":"Stop","sign_type":"stop","sign_condition":"good","sign_sadc_compliant":null,"sign_visibility":null},"shelvet":{"survey_id":"row-shelvet","asset_category":"shelvet","road_name":"shelvet road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-shelvet","asset_category":"shelvet","road_name":"shelvet road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","shelvets_type":"box","shelvet_condition":"fair","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"shelvets_type":"box","shelvet_condition":"fair"},"culvert":{"survey_id":"row-culvert","asset_category":"culvert","road_name":"culvert road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-culvert","asset_category":"culvert","road_name":"culvert road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","culvet_class":"major","culvet_serviceability":"good","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"culvet_class":"major","culvet_type":null,"culvet_serviceability":"good"},"piped_causeway":{"survey_id":"row-causeway","asset_category":"piped_causeway","road_name":"piped_causeway road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-causeway","asset_category":"piped_causeway","road_name":"piped_causeway road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","causeway_name":"Stream","causeway_condition":"fair","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"causeway_name":"Stream","causeway_condition":"fair","causeway_pipe_material":null,"causeway_pipe_diameter":null,"causeway_drainage":null,"causeway_serviceability":null},"drift":{"survey_id":"row-drift","asset_category":"drift","road_name":"drift road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-drift","asset_category":"drift","road_name":"drift road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","drift_name":"River","drift_width":"8","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"drift_name":"River","drift_condition":null,"drift_surface":null,"drift_passability":null,"drift_width":8},"grid":{"survey_id":"row-grid","asset_category":"grid","road_name":"grid road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-grid","asset_category":"grid","road_name":"grid road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","grid_name":"Cattle","grid_condition":"good","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"grid_name":"Cattle","grid_condition":"good","grid_material":null,"grid_operational":null},"catchpit":{"survey_id":"row-catchpit","asset_category":"catchpit","road_name":"catchpit road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-catchpit","asset_category":"catchpit","road_name":"catchpit road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","catchpit_condition":"poor","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"catchpit_condition":"poor","road_condition":"poor"},"traffic_calming":{"survey_id":"row-calming","asset_category":"traffic_calming","road_name":"traffic_calming road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-calming","asset_category":"traffic_calming","road_name":"traffic_calming road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","traffic_calming_type":"hump","traffic_calming_condition":"fair","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"traffic_calming_type":"hump","traffic_calming_condition":"fair","road_condition":"fair"},"traffic_lights":{"survey_id":"row-lights","asset_category":"traffic_lights","road_name":"traffic_lights road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-lights","asset_category":"traffic_lights","road_name":"traffic_lights road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","traffic_lights_location":"CBD","traffic_lights_phases":"3","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"traffic_lights_location":"CBD","traffic_lights_condition":null,"traffic_lights_operational":null,"traffic_lights_type":null,"traffic_lights_phases":3},"streetlight":{"survey_id":"row-light","asset_category":"streetlight","road_name":"streetlight road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps_point":"-17.8292 31.0522 1400 4.2","image_sadc_compliant":"yes","photo":null,"photos":null,"raw_data":{"id":"row-light","asset_category":"streetlight","road_name":"streetlight road","section_name":"Section A","surveyor_name":"Training","survey_date":"2026-10-29","gps":"-17.8292 31.0522 1400 4.2","image_SADC_compliant":"yes","source":"mobile_app","user_id":"usr-training-1","streetlight_type":"led","streetlight_count":"2","_geolocation":[-17.8292,31.0522],"province":"Harare","district":"Harare"},"source":"mobile_app","gps_accuracy_m":4.2,"streetlight_type":"led","streetlight_condition":null,"streetlight_power_source":null,"streetlight_operational":null,"streetlight_count":2}};

const categories = Object.keys(categoryToTable);
assert.deepEqual(Object.keys(fixtures).sort(), [...categories].sort(), "every category has a fixture");

for (const category of categories) {
  const table = categoryToTable[category];
  const actual = mapDraftToSupabaseTable(normaliseRecord(structuredClone(fixtures[category])), table);
  assert.equal(JSON.stringify(actual), JSON.stringify(expected[category]), category);
}

console.log("survey row snapshot matches (" + categories.length + " categories)");
