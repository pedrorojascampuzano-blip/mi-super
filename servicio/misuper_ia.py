#!/usr/bin/env python3
"""IA de Mi Súper por la orquesta (v33).

Cuando el teléfono tiene la orquesta conectada y no hay API Key en Ajustes, la app pide aquí
lo mismo que pediría a Gemini/Claude/OpenAI/DeepSeek: un prompt y, opcional, una foto.

  POST /misuper-ia/ia   {"prompt": str, "image": {"mime": str, "data": base64}?, "json": bool}
     → {"ok": true, "text": str, "via": "deepseek"|"claude"}  ·  {"ok": false, "error": str}
  GET  /misuper-ia/salud → {"ok": true}

Texto: DeepSeek (llave en ~/.config/deepseek/api_key), si falla, Claude CLI.
Con foto: Claude CLI (haiku) leyendo la imagen de un archivo temporal que se borra al terminar.

Corre en el mini en 127.0.0.1:8898, publicado solo al tailnet con
`tailscale serve --bg --set-path /misuper-ia http://127.0.0.1:8898`. Fuera del tailnet no existe.
Además exige el header Tailscale-User-Login que pone `tailscale serve`.
Copia instalada: ~/.local/bin/orq/misuper_ia.py (LaunchAgent com.pedro.misuper-ia). La fuente es esta.
"""
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PUERTO = int(os.environ.get("MISUPER_IA_PORT", "8898"))
ORIGENES = {
    "https://pedrorojascampuzano-blip.github.io",
    "http://localhost:8765", "http://127.0.0.1:8765",
}
MAX_PROMPT = 12000
MAX_IMG_B64 = 8_000_000
DS_KEY_FILE = os.path.expanduser("~/.config/deepseek/api_key")
CLAUDE = shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")
EXIGIR_TAILNET = os.environ.get("MISUPER_IA_SIN_TAILNET") != "1"   # solo pruebas locales


def deepseek(prompt, want_json):
    key = open(DS_KEY_FILE).read().strip()
    body = {"model": "deepseek-chat", "messages": [{"role": "user", "content": prompt}], "temperature": 0.4}
    if want_json:
        body["response_format"] = {"type": "json_object"}
    req = urllib.request.Request("https://api.deepseek.com/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "Authorization": "Bearer " + key})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.load(r)
    return data["choices"][0]["message"]["content"] or ""


def claude_cli(prompt, image=None):
    tmp = tempfile.mkdtemp(prefix="misuper-ia-")
    try:
        args = [CLAUDE, "-p", "--model", "haiku", "--output-format", "text", "--no-session-persistence"]
        texto = prompt
        if image:
            ext = {"image/png": "png", "image/webp": "webp", "image/gif": "gif"}.get(image.get("mime", ""), "jpg")
            ruta = os.path.join(tmp, "foto." + ext)
            with open(ruta, "wb") as fh:
                fh.write(base64.b64decode(image["data"]))
            texto = f"Lee la imagen {ruta} con la herramienta Read. {prompt}"
            args += ["--allowedTools", "Read", "--add-dir", tmp]
        else:
            args += ["--tools", ""]
        out = subprocess.run(args, input=texto, capture_output=True, text=True, timeout=150, cwd=tmp,
                             env={**os.environ, "FARO_JOB_ID": "", "FARO_ACK_FILE": ""})
        if out.returncode != 0 or not out.stdout.strip():
            raise RuntimeError((out.stderr or out.stdout or "sin salida").strip()[:300])
        return out.stdout.strip()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def responder(body, ds=deepseek, cl=claude_cli):
    """Lógica pura (inyectable en pruebas). Devuelve (status, dict)."""
    prompt = str(body.get("prompt") or "").strip()
    image = body.get("image") or None
    want_json = bool(body.get("json"))
    if not prompt:
        return 400, {"ok": False, "error": "falta prompt"}
    if len(prompt) > MAX_PROMPT:
        return 413, {"ok": False, "error": "prompt demasiado largo"}
    if image is not None:
        if not isinstance(image, dict) or not image.get("data"):
            return 400, {"ok": False, "error": "imagen sin datos"}
        if len(image["data"]) > MAX_IMG_B64:
            return 413, {"ok": False, "error": "foto demasiado grande"}
    errores = []
    if not image:
        try:
            return 200, {"ok": True, "text": ds(prompt, want_json), "via": "deepseek"}
        except Exception as e:  # noqa: BLE001
            errores.append(f"deepseek: {e}")
    try:
        return 200, {"ok": True, "text": cl(prompt, image), "via": "claude"}
    except Exception as e:  # noqa: BLE001
        errores.append(f"claude: {e}")
    return 502, {"ok": False, "error": " | ".join(errores)[:500]}


class H(BaseHTTPRequestHandler):
    def _cors(self):
        o = self.headers.get("Origin", "")
        if o in ORIGENES:
            self.send_header("Access-Control-Allow-Origin", o)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
            # Chrome (Private Network Access): página pública → IP del tailnet
            if self.headers.get("Access-Control-Request-Private-Network"):
                self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _ruta(self):
        p = self.path.split("?")[0]
        return p[len("/misuper-ia"):] if p.startswith("/misuper-ia") else p

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self._ruta() in ("/salud", "/salud/"):
            return self._send(200, {"ok": True})
        self._send(404, {"ok": False, "error": "no existe"})

    def do_POST(self):
        if self._ruta() not in ("/ia", "/ia/"):
            return self._send(404, {"ok": False, "error": "no existe"})
        if EXIGIR_TAILNET and not self.headers.get("Tailscale-User-Login"):
            return self._send(403, {"ok": False, "error": "solo desde el tailnet"})
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_IMG_B64 + MAX_PROMPT + 4096:
                return self._send(413, {"ok": False, "error": "demasiado grande"})
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception:  # noqa: BLE001
            return self._send(400, {"ok": False, "error": "JSON inválido"})
        code, obj = responder(body)
        sys.stderr.write(f"ia {code} via={obj.get('via')} img={bool(body.get('image'))} len={len(str(body.get('prompt','')))}\n")
        self._send(code, obj)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PUERTO), H).serve_forever()
