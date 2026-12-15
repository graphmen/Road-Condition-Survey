import unittest

from backend.collect_backup.mapping import answers_for_row, geometry_answer, photo_paths, row_fingerprint


class MappingTests(unittest.TestCase):
    def test_road_line_and_photos(self):
        row = {
            "survey_id": "s1",
            "surveyor_name": "Ada",
            "survey_date": "2026-12-12T08:00:00Z",
            "road_name": "A1",
            "gps_point": "-17.8 31.0 1200 4",
            "segment_geojson": '{"type":"LineString","coordinates":[[31.0,-17.8],[31.1,-17.9]]}',
            "photos": ["surveys/s1/1.jpg", "surveys/s1/2.jpg"],
            "paved_road_condition": "fair",
            "raw_data": {"user_id": "u1", "servitude_vegetation_001": "light"},
        }
        geom = geometry_answer("sealed", row)
        self.assertEqual(geom["type"], "LineString")
        self.assertEqual(photo_paths(row, 6), ["surveys/s1/1.jpg", "surveys/s1/2.jpg"])
        answers = answers_for_row(
            "sealed",
            row,
            ["survey_id", "surveyor_name", "survey_date", "road_name", "vegetation", "user_id", "paved_road_condition", "photo_1"],
            {"photo_1": "http://collect/photo.jpg"},
        )
        self.assertEqual(answers["vegetation"], "light")
        self.assertEqual(answers["user_id"], "u1")
        self.assertEqual(answers["survey_date"], "2026-12-12")
        self.assertEqual(answers["photo_1"], "http://collect/photo.jpg")
        self.assertEqual(row_fingerprint(row), row_fingerprint(dict(row)))

    def test_point_from_gps(self):
        row = {"gps_point": "-18.0 32.5", "survey_id": "p1"}
        geom = geometry_answer("bridge", row)
        self.assertEqual(geom, {"type": "Point", "coordinates": [32.5, -18.0]})


if __name__ == "__main__":
    unittest.main()
