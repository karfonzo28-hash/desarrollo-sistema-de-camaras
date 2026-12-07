"""Pruebas unitarias de seguridad, validación de entradas, sesiones HMAC y rate limiting."""
import tempfile
import unittest
from pathlib import Path

from pydantic import ValidationError

from app.core.security import LoginRateLimiter, create_session_token, resolve_session_user, verify_session_token
from app.core.validation import (
    PeticionRespuestaIn,
    SettingsIn,
    evaluate_password,
    mask_source,
    preserve_masked_source,
    safe_join_under,
    validate_camera_source,
)
from app.db import Database


class TestSecurityAndValidation(unittest.TestCase):
    def test_safe_join_under_blocks_path_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            ok = safe_join_under(base, "20261207_abc123.jpg")
            self.assertEqual(ok.parent, base.resolve())
            self.assertEqual(ok.name, "20261207_abc123.jpg")

            for bad in ("", "..", ".", "../secret.txt", "../../etc/passwd", "/etc/passwd", "a/b.jpg", "a\\b.jpg", "x\x00.jpg"):
                with self.assertRaises(ValueError, msg=f"Debió rechazar: {bad!r}"):
                    safe_join_under(base, bad)

    def test_validate_camera_source_allows_valid_and_blocks_ssrf_or_local_files(self):
        self.assertEqual(validate_camera_source("0"), "0")
        self.assertEqual(validate_camera_source("rtsp://admin:clave@192.168.1.50:554/Streaming/Channels/101"),
                         "rtsp://admin:clave@192.168.1.50:554/Streaming/Channels/101")
        self.assertEqual(validate_camera_source("http://192.168.1.60:8081"), "http://192.168.1.60:8081")

        for bad in (
            "",
            "/etc/passwd",
            "C:\\Windows\\win.ini",
            "file:///etc/passwd",
            "ftp://192.168.1.50/stream",
            "http://169.254.169.254/latest/meta-data/",
            "http://127.0.0.1:8000/api/stats",
            "http://localhost:8000/",
            "http://0.0.0.0:8080/",
            "999",
        ):
            with self.assertRaises(ValueError, msg=f"Debió rechazar: {bad!r}"):
                validate_camera_source(bad)

    def test_mask_and_preserve_camera_credentials(self):
        raw = "rtsp://admin:SuperSecreta123@192.168.1.10:554/Streaming/Channels/101"
        masked = mask_source(raw)
        self.assertNotIn("SuperSecreta123", masked)
        self.assertIn("admin:****@192.168.1.10:554", masked)
        self.assertEqual(preserve_masked_source(masked, raw), raw)

        changed_path = "rtsp://admin:****@192.168.1.10:554/Streaming/Channels/102"
        self.assertEqual(
            preserve_masked_source(changed_path, raw),
            "rtsp://admin:SuperSecreta123@192.168.1.10:554/Streaming/Channels/102",
        )

        new_pw = "rtsp://admin:NuevaClave@192.168.1.10:554/Streaming/Channels/101"
        self.assertEqual(preserve_masked_source(new_pw, raw), new_pw)

    def test_password_policy_allows_symbols_and_enforces_min_length(self):
        ok, _, _ = evaluate_password("abc12")
        self.assertFalse(ok)

        ok, level, _ = evaluate_password("Segura#2026!")
        self.assertTrue(ok)
        self.assertEqual(level, "segura")

        ok, level, _ = evaluate_password("clave123")
        self.assertTrue(ok)
        self.assertEqual(level, "media")

    def test_settings_and_peticion_models_validate_bounds(self):
        valid = SettingsIn(det_threshold=0.75, rec_threshold=0.4, process_width=640, unknown_cooldown_min=15)
        self.assertEqual(valid.process_width, 640)

        with self.assertRaises(ValidationError):
            SettingsIn(process_width=0)
        with self.assertRaises(ValidationError):
            SettingsIn(det_threshold=2.5)
        with self.assertRaises(ValidationError):
            PeticionRespuestaIn(estado="hackeada")

        resp = PeticionRespuestaIn(estado="aprobada", respuesta_notas="OK")
        self.assertEqual(resp.estado, "aprobada")

    def test_session_tokens_and_db_revocation(self):
        secret = "test_secret_key_for_unit_tests_only_1234567890"
        with tempfile.TemporaryDirectory() as tmp:
            db = Database(Path(tmp) / "test.db")
            admin = db.verify_usuario_login("admin1", "admin")
            self.assertIsNotNone(admin)

            tok = create_session_token(admin, secret=secret, ttl=300)
            payload = verify_session_token(tok, secret=secret)
            self.assertIsNotNone(payload)
            self.assertEqual(payload["username"], "admin1")

            # Token adulterado debe fallar
            self.assertIsNone(verify_session_token(tok + "x", secret=secret))
            # Token expirado debe fallar
            expired = create_session_token(admin, secret=secret, ttl=-5)
            self.assertIsNone(verify_session_token(expired, secret=secret))

            resolved = resolve_session_user(tok, db, secret=secret)
            self.assertIsNotNone(resolved)
            self.assertEqual(resolved["rol"], "admin")

            # Si se elimina el usuario, el token queda revocado inmediatamente
            db.delete_usuario(admin["id"])
            self.assertIsNone(resolve_session_user(tok, db, secret=secret))

    def test_login_rate_limiter(self):
        lim = LoginRateLimiter(max_attempts=3, window_seconds=60)
        self.assertFalse(lim.is_blocked("10.0.0.1", now=100))
        lim.record_failure("10.0.0.1", now=101)
        lim.record_failure("10.0.0.1", now=102)
        self.assertFalse(lim.is_blocked("10.0.0.1", now=103))
        lim.record_failure("10.0.0.1", now=103)
        self.assertTrue(lim.is_blocked("10.0.0.1", now=104))
        # Pasada la ventana se desbloquea
        self.assertFalse(lim.is_blocked("10.0.0.1", now=170))
        lim.record_failure("10.0.0.1", now=171)
        lim.reset("10.0.0.1")
        self.assertFalse(lim.is_blocked("10.0.0.1", now=172))


if __name__ == "__main__":
    unittest.main()
