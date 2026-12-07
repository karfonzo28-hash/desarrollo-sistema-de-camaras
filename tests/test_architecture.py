"""Pruebas estructurales: garantiza cero colisiones de rutas, capas limpias, assets válidos y cero XSS inline."""
import ast
import re
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
APP_DIR = ROOT_DIR / "app"
ROUTERS_DIR = APP_DIR / "routers"
STATIC_DIR = ROOT_DIR / "static"


def _extract_router_routes(router_file: Path) -> list[tuple[str, str]]:
    tree = ast.parse(router_file.read_text(encoding="utf-8"), filename=str(router_file))
    prefix = ""
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id == "router" and isinstance(node.value, ast.Call):
                    for kw in node.value.keywords:
                        if kw.arg == "prefix" and isinstance(kw.value, ast.Constant):
                            prefix = str(kw.value.value)

    routes: list[tuple[str, str]] = []
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for dec in node.decorator_list:
                if isinstance(dec, ast.Call) and isinstance(dec.func, ast.Attribute):
                    if isinstance(dec.func.value, ast.Name) and dec.func.value.id == "router":
                        method = dec.func.attr.upper()
                        path = ""
                        if dec.args and isinstance(dec.args[0], ast.Constant):
                            path = str(dec.args[0].value)
                        full = f"{prefix}{path}" or "/"
                        routes.append((method, full))
    return routes


class TestModularArchitecture(unittest.TestCase):
    def test_main_is_thin_and_includes_all_routers(self):
        main_src = (APP_DIR / "main.py").read_text(encoding="utf-8")
        self.assertLess(len(main_src.splitlines()), 100)
        router_names = sorted(p.stem for p in ROUTERS_DIR.glob("*.py") if p.stem != "__init__")
        self.assertEqual(
            router_names,
            ["audit", "auth", "cameras", "events", "files", "persons", "petitions", "settings", "users"],
        )
        for name in router_names:
            self.assertIn(f"app.include_router({name}.router)", main_src)

    def test_no_duplicate_routes_and_critical_endpoints_present(self):
        all_routes: list[tuple[str, str]] = []
        for router_file in sorted(ROUTERS_DIR.glob("*.py")):
            if router_file.stem == "__init__":
                continue
            all_routes.extend(_extract_router_routes(router_file))

        # Cero colisiones (mismo método + misma ruta)
        self.assertEqual(len(all_routes), len(set(all_routes)), f"Rutas duplicadas detectadas: {all_routes}")

        route_set = set(all_routes)
        expected_critical = {
            ("POST", "/api/auth/login"),
            ("POST", "/api/auth/logout"),
            ("GET", "/api/auth/me"),
            ("GET", "/api/cameras/discover"),
            ("GET", "/api/cameras"),
            ("POST", "/api/cameras"),
            ("PUT", "/api/cameras/{cid}"),
            ("DELETE", "/api/cameras/{cid}"),
            ("GET", "/stream/{cid}"),
            ("GET", "/api/persons"),
            ("POST", "/api/persons/capture"),
            ("POST", "/api/persons/upload"),
            ("POST", "/api/persons/from_snapshot"),
            ("GET", "/api/events"),
            ("GET", "/api/attendance"),
            ("GET", "/api/stats"),
            ("GET", "/api/settings"),
            ("POST", "/api/settings"),
            ("GET", "/api/usuarios"),
            ("POST", "/api/usuarios"),
            ("GET", "/api/peticiones"),
            ("POST", "/api/peticiones"),
            ("POST", "/api/peticiones/{pid}/responder"),
            ("GET", "/api/auditoria"),
            ("WEBSOCKET", "/ws"),
            ("GET", "/snapshots/{filename}"),
            ("GET", "/faces/{filename}"),
            ("GET", "/"),
        }
        self.assertTrue(expected_critical.issubset(route_set), f"Faltan rutas: {expected_critical - route_set}")

    def test_core_and_db_do_not_import_routers_or_deps(self):
        forbidden = ("routers", "deps", "main")
        for sub in ("core", "db"):
            for py_file in (APP_DIR / sub).glob("*.py"):
                tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
                for node in ast.walk(tree):
                    if isinstance(node, ast.ImportFrom) and node.module:
                        for bad in forbidden:
                            self.assertNotIn(bad, node.module.split("."), f"Import circular/prohibido en {py_file}: {node.module}")

    def test_no_shadowing_legacy_flat_files(self):
        for legacy in ("auth.py", "cameras.py", "config.py", "db.py", "discovery.py", "engine.py", "validation.py"):
            self.assertFalse((APP_DIR / legacy).exists(), f"Archivo plano legacy aún existe: app/{legacy}")

    def test_frontend_assets_modular_valid_and_zero_inline_onclick(self):
        self.assertFalse((STATIC_DIR / "app.js").exists(), "Monolito static/app.js no debe existir")
        self.assertFalse((STATIC_DIR / "style.css").exists(), "Monolito static/style.css no debe existir")

        html = (STATIC_DIR / "index.html").read_text(encoding="utf-8")
        # Todas las referencias /static/... en index.html deben existir en disco
        refs = re.findall(r'(?:href|src)="/static/([^"?]+)', html)
        self.assertGreaterEqual(len(refs), 7)
        for rel in refs:
            self.assertTrue((STATIC_DIR / rel).is_file(), f"Asset referenciado inexistente: static/{rel}")

        # Cero handlers inline onclick= en HTML o módulos JS
        self.assertNotIn("onclick=", html)
        for js_file in (STATIC_DIR / "js").glob("*.js"):
            self.assertNotIn("onclick=", js_file.read_text(encoding="utf-8"), f"onclick inline en {js_file}")

        # Llaves balanceadas en todos los módulos CSS
        css_files = sorted((STATIC_DIR / "css").glob("*.css"))
        self.assertEqual(len(css_files), 6)
        for css_file in css_files:
            content = css_file.read_text(encoding="utf-8")
            self.assertEqual(content.count("{"), content.count("}"), f"Llaves desbalanceadas en {css_file}")


if __name__ == "__main__":
    unittest.main()
