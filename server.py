#!/usr/bin/env python3
"""Servidor local de TrackIA: archivos estáticos + guardado en disco. Solo biblioteca estándar.

    python3 server.py [--port 8000]

Los modelos se guardan como JSON en data/models y los récords en data/ghosts.
"""
import argparse
import json
import os
import re
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
KINDS = ("models", "ghosts")
# Campos pesados que no hacen falta para mostrar una lista.
HEAVY_FIELDS = ("elites", "lapGenomes", "history", "ghost", "data", "reward")
MAX_BODY = 16 * 1024 * 1024
ID_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
API_PATTERN = re.compile(r"/api/(\w+)(?:/([^/]+))?")
LOCAL_NAMES = ("localhost", "127.0.0.1")


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".woff2": "font/woff2",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    # --- Rutas -------------------------------------------------------------

    def do_GET(self):
        route = self.api_route()
        if route is None:
            return super().do_GET()
        kind, item = route
        if kind == "status":
            return self.reply(200, {"app": "trackia"})
        if not self.valid(kind, item):
            return None
        if item is None:
            return self.reply(200, self.listing(kind))
        path = self.item_path(kind, item)
        if not path.is_file():
            return self.reply(404, {"error": "No existe"})
        return self.reply_bytes(200, path.read_bytes())

    def do_PUT(self):
        route = self.writable_route()
        if route is None:
            return
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= MAX_BODY:
            self.close_connection = True
            return self.reply(413, {"error": "Tamaño no válido"})
        try:
            payload = json.loads(self.rfile.read(length))
        except ValueError:
            return self.reply(400, {"error": "JSON no válido"})
        if not isinstance(payload, dict) or payload.get("id") != route[1]:
            return self.reply(400, {"error": "El id no coincide con la ruta"})
        self.write_atomically(self.item_path(*route), payload)
        self.reply(200, {"ok": True})

    def do_DELETE(self):
        route = self.writable_route()
        if route is None:
            return
        self.item_path(*route).unlink(missing_ok=True)
        self.reply(200, {"ok": True})

    # --- Utilidades --------------------------------------------------------

    def api_route(self):
        match = API_PATTERN.fullmatch(unquote(urlsplit(self.path).path))
        return match.groups() if match else None

    def writable_route(self):
        """Ruta de un elemento, solo si la petición viene de la propia página."""
        self.close_connection = True  # por si se responde sin leer el cuerpo
        origin = self.headers.get("Origin")
        if urlsplit(f"//{self.headers.get('Host', '')}").hostname not in LOCAL_NAMES or (
            origin and urlsplit(origin).netloc != self.headers.get("Host")
        ):
            self.reply(403, {"error": "Origen no permitido"})
            return None
        route = self.api_route()
        if route is None or route[1] is None:
            self.reply(404, {"error": "Ruta desconocida"})
            return None
        return route if self.valid(*route) else None

    def valid(self, kind, item):
        if kind in KINDS and (item is None or ID_PATTERN.fullmatch(item)):
            return True
        self.reply(404, {"error": "Ruta desconocida"})
        return False

    @staticmethod
    def item_path(kind, item):
        return DATA / kind / f"{item}.json"

    @staticmethod
    def listing(kind):
        items = []
        for path in sorted((DATA / kind).glob("*.json")):
            try:
                item = json.loads(path.read_text("utf-8"))
                items.append({k: v for k, v in item.items() if k not in HEAVY_FIELDS})
            except (ValueError, AttributeError, OSError) as error:
                print(f"Aviso: se ignora {path.name}: {error}")
        return items

    @staticmethod
    def write_atomically(path, payload):
        path.parent.mkdir(parents=True, exist_ok=True)
        handle, temp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
        with os.fdopen(handle, "w", encoding="utf-8") as file:
            json.dump(payload, file, ensure_ascii=False, separators=(",", ":"))
        os.replace(temp, path)

    def reply(self, status, payload):
        self.reply_bytes(status, json.dumps(payload, ensure_ascii=False).encode())

    def reply_bytes(self, status, body):
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, format, *args):
        if args and str(args[1] if len(args) > 1 else "")[:1] in ("4", "5"):
            super().log_message(format, *args)


def main():
    parser = argparse.ArgumentParser(description="Servidor local de TrackIA")
    parser.add_argument("--port", type=int, default=8000)
    port = parser.parse_args().port
    for kind in KINDS:
        (DATA / kind).mkdir(parents=True, exist_ok=True)
    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError as error:
        raise SystemExit(f"No se puede usar el puerto {port} ({error.strerror}). Prueba con --port {port + 1}")
    print(f"TrackIA listo en http://localhost:{port}  (Ctrl+C para salir)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
