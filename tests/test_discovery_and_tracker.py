"""Pruebas unitarias de descubrimiento de cámaras (XML seguro) y UnknownTracker."""
import sys
import types
import unittest
from unittest.mock import patch

import numpy as np

from app.vision.discovery import _build_rtsp_template, _safe_xml_fromstring


class TestDiscoveryAndUnknownTracker(unittest.TestCase):
    def test_safe_xml_blocks_xxe_and_parses_valid_sadp(self):
        xxe = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Probe>&xxe;</Probe>'
        self.assertIsNone(_safe_xml_fromstring(xxe))

        valid = '<?xml version="1.0"?><ProbeMatch><IPv4Address>192.168.1.50</IPv4Address></ProbeMatch>'
        root = _safe_xml_fromstring(valid)
        self.assertIsNotNone(root)

    def test_rtsp_templates(self):
        self.assertIn("/Streaming/Channels/101", _build_rtsp_template("192.168.1.10", "Hikvision"))
        self.assertIn("/cam/realmonitor", _build_rtsp_template("192.168.1.11", "Dahua"))
        self.assertIn("/stream1", _build_rtsp_template("192.168.1.12", "Generic"))

    def test_unknown_tracker_cooldown_and_reincidence(self):
        # Permitir probar UnknownTracker incluso sin OpenCV instalado en CI ligero
        injected_stub = False
        if "cv2" not in sys.modules:
            sys.modules["cv2"] = types.ModuleType("cv2")
            injected_stub = True
        try:
            from app.vision.engine import UnknownTracker

            tracker = UnknownTracker(retention_hours=4)
            emb = np.ones(128, dtype=np.float32)
            emb /= np.linalg.norm(emb)

            with patch("app.vision.engine.get_settings_snapshot", return_value={"unknown_cooldown_min": 15, "rec_threshold": 0.40}):
                with patch("app.vision.engine.time.time", return_value=1000.0):
                    is_rein, info, should_log = tracker.check_and_update(emb, 1, "Portón 1")
                    self.assertFalse(is_rein)
                    self.assertTrue(should_log)
                    self.assertEqual(info["sightings"], 1)

                # Dentro de los 15 minutos -> silencio
                with patch("app.vision.engine.time.time", return_value=1000.0 + 300.0):
                    is_rein, _, should_log = tracker.check_and_update(emb, 1, "Portón 1")
                    self.assertFalse(is_rein)
                    self.assertFalse(should_log)

                # Pasados los 15 minutos -> alerta de reincidencia
                with patch("app.vision.engine.time.time", return_value=1000.0 + 905.0):
                    is_rein, info, should_log = tracker.check_and_update(emb, 2, "Pasillo")
                    self.assertTrue(is_rein)
                    self.assertTrue(should_log)
                    self.assertIn("Portón 1", info["notes"])
        finally:
            if injected_stub:
                sys.modules.pop("cv2", None)


if __name__ == "__main__":
    unittest.main()
