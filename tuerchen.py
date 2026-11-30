"""Verschlüsselt die Türchen aus content/NN/ nach docs/data/NN.json.

Aufruf über ./tuerchen (legt beim ersten Mal die Python-Umgebung an).
  ./tuerchen          verschlüsselt neue oder geänderte Türchen
  ./tuerchen --alle   verschlüsselt alle Türchen neu
"""
import base64
import getpass
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = Path(__file__).resolve().parent
CONTENT = ROOT / "content"
OUT = ROOT / "docs" / "data"
META = OUT / "meta.json"
ITERATIONS = 250_000
CHECK = "emma"

IMAGE = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
         ".heic": "image/heic", ".webp": "image/webp", ".gif": "image/gif"}
AUDIO = {".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg"}


def b64(data):
    return base64.b64encode(data).decode()


def derive_key(password, salt, iterations):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations, dklen=32)


def encrypt(key, text):
    iv = os.urandom(12)
    ct = AESGCM(key).encrypt(iv, text.encode(), None)
    return {"iv": b64(iv), "ct": b64(ct)}


def decrypt(key, box):
    iv = base64.b64decode(box["iv"])
    return AESGCM(key).decrypt(iv, base64.b64decode(box["ct"]), None).decode()


def ask_password():
    if os.environ.get("KALENDER_PASSWORT"):
        return os.environ["KALENDER_PASSWORT"]
    return getpass.getpass("Passwort: ")


def load_key():
    if META.exists():
        meta = json.loads(META.read_text())
        key = derive_key(ask_password(), base64.b64decode(meta["salt"]), meta["iter"])
        try:
            decrypt(key, meta["check"])
        except InvalidTag:
            sys.exit("Falsches Passwort – es muss dasselbe sein wie beim ersten Mal.")
        return key

    print("Erstes Mal: Lege das Passwort fest, mit dem Emma den Kalender öffnet.")
    password = ask_password()
    if not os.environ.get("KALENDER_PASSWORT") and getpass.getpass("Nochmal: ") != password:
        sys.exit("Die Passwörter stimmen nicht überein.")
    if not password:
        sys.exit("Das Passwort darf nicht leer sein.")
    salt = os.urandom(16)
    key = derive_key(password, salt, ITERATIONS)
    OUT.mkdir(parents=True, exist_ok=True)
    META.write_text(json.dumps({"salt": b64(salt), "iter": ITERATIONS, "check": encrypt(key, CHECK)}))
    return key


def data_uri(mime, data):
    return f"data:{mime};base64,{b64(data)}"


def image_uri(file):
    ext = file.suffix.lower()
    if ext == ".gif":
        return data_uri("image/gif", file.read_bytes())
    # Fotos verkleinern und als JPEG speichern (sips gibt es auf jedem Mac).
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "bild.jpg"
        try:
            subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "82",
                            "-Z", "1600", str(file), "--out", str(out)],
                           check=True, capture_output=True)
            return data_uri("image/jpeg", out.read_bytes())
        except (OSError, subprocess.CalledProcessError):
            print(f"  ! {file.name} konnte nicht verkleinert werden, nehme das Original")
            return data_uri(IMAGE[ext], file.read_bytes())


def read_text(folder):
    files = sorted(f for f in folder.iterdir() if f.suffix.lower() in (".txt", ".md"))
    if not files:
        return "", ""
    lines = files[0].read_text(encoding="utf-8").strip().splitlines()
    title = ""
    if lines and lines[0].startswith("# "):
        title = lines.pop(0)[2:].strip()
    return title, "\n".join(lines).strip()


def build_day(folder):
    files = sorted(f for f in folder.iterdir() if not f.name.startswith("."))
    title, text = read_text(folder)
    images = [image_uri(f) for f in files if f.suffix.lower() in IMAGE]
    audio = [data_uri(AUDIO[f.suffix.lower()], f.read_bytes()) for f in files if f.suffix.lower() in AUDIO]
    if not (title or text or images or audio):
        return None
    return {"title": title, "text": text, "images": images, "audio": audio}


def main():
    force = "--alle" in sys.argv
    if not CONTENT.exists():
        sys.exit("Kein content/-Ordner gefunden.")
    key = load_key()

    days = sorted((int(d.name), d) for d in CONTENT.iterdir()
                  if d.is_dir() and re.fullmatch(r"\d{1,2}", d.name) and 1 <= int(d.name) <= 24)
    for n, folder in days:
        out = OUT / f"{n:02d}.json"
        newest = max([folder.stat().st_mtime] + [f.stat().st_mtime for f in folder.iterdir()])
        if not force and out.exists() and out.stat().st_mtime >= newest:
            continue
        day = build_day(folder)
        if day is None:
            print(f"  – Türchen {n} ist noch leer")
            continue
        out.write_text(json.dumps(encrypt(key, json.dumps(day))))
        print(f"  ✓ Türchen {n} verschlüsselt ({out.stat().st_size // 1024} KB)")
    print("Fertig.")


if __name__ == "__main__":
    main()
