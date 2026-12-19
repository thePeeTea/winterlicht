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
SPECIAL = {"gutschein.txt", "quiz.txt", "spiel.txt", "puzzle.txt", "memory.txt", "rubbellos.txt", "wortsuche.txt"}
# Gesichter für das Spiel, werden nicht als normale Fotos angezeigt.
FACES = {"spieler", "geist"}
# Das Puzzle-Foto wird zerschnitten statt normal angezeigt.
PUZZLE = "puzzle"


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


def image_uri(file, size=1600):
    ext = file.suffix.lower()
    if ext == ".gif":
        return data_uri("image/gif", file.read_bytes())
    # Fotos verkleinern und als JPEG speichern (sips gibt es auf jedem Mac).
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "bild.jpg"
        try:
            subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "82",
                            "-Z", str(size), str(file), "--out", str(out)],
                           check=True, capture_output=True)
            return data_uri("image/jpeg", out.read_bytes())
        except (OSError, subprocess.CalledProcessError):
            print(f"  ! {file.name} konnte nicht verkleinert werden, nehme das Original")
            return data_uri(IMAGE[ext], file.read_bytes())


def face_uri(file, size=256):
    """Schneidet die Mitte quadratisch aus und verkleinert sie auf size Pixel."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "gesicht.jpg"
        try:
            info = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", str(file)],
                                  check=True, capture_output=True, text=True).stdout
            w, h = (int(re.search(rf"{k}: (\d+)", info).group(1)) for k in ("pixelWidth", "pixelHeight"))
            side = min(w, h)
            subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "85",
                            "-c", str(side), str(side), "-Z", str(size), str(file), "--out", str(out)],
                           check=True, capture_output=True)
            return data_uri("image/jpeg", out.read_bytes())
        except (OSError, subprocess.CalledProcessError, AttributeError):
            print(f"  ! {file.name} konnte nicht zugeschnitten werden, nehme das Original")
            return data_uri(IMAGE[file.suffix.lower()], file.read_bytes())


def read_game(file, faces, n):
    """Kopf mit Titel, "Spieler:"/"Geist:" und Einleitung, dann "=== Ziel" und "=== Karte".
    Kartenzeilen dürfen hinten " | Ort | km/h" tragen."""
    parts = re.split(r"^=== *(\w+) *$", file.read_text(encoding="utf-8").strip(), flags=re.M)
    sections = {name.lower(): body.strip() for name, body in zip(parts[1::2], parts[2::2])}
    head = parts[0].strip().splitlines()
    title = head.pop(0)[2:].strip() if head and head[0].startswith("# ") else ""
    names = {"spieler": "", "geist": ""}
    intro = []
    for line in head:
        key, _, value = line.partition(":")
        if key.strip().lower() in names and value.strip():
            names[key.strip().lower()] = value.strip()
        else:
            intro.append(line)
    rows, labels, zones = [], {}, {}
    for line in sections.get("karte", "").splitlines():
        cells = [c.strip() for c in line.split("|")]
        if not cells[0]:
            continue
        if len(cells) > 1 and cells[1]:
            labels[str(len(rows))] = cells[1]
        if len(cells) > 2 and cells[2]:
            zones[str(len(rows))] = int(cells[2])
        rows.append(cells[0])
    if not rows or len({len(r) for r in rows}) != 1:
        sys.exit(f"Türchen {n}: Die Karte in spiel.txt fehlt oder ihre Zeilen sind unterschiedlich lang.")
    return {
        "title": title, "intro": "\n".join(intro).strip(), "goal": sections.get("ziel", ""),
        "playerName": names["spieler"] or "Du", "ghostName": names["geist"] or "Der Geist",
        "player": faces.get("spieler"), "ghost": faces.get("geist"),
        "map": rows, "labels": labels, "zones": zones,
    }


def read_coloring(folder):
    """Ausmalseiten aus malbuch/: SVG (Titel aus <title>) oder Schwarz-Weiß-PNG
    (Titel aus dem Dateinamen ohne führende Nummer), sortiert nach Dateiname."""
    pages = []
    for file in sorted(folder.iterdir(), key=lambda f: f.name):
        if file.suffix.lower() == ".svg":
            svg = file.read_text(encoding="utf-8")
            title = re.search(r"<title>(.*?)</title>", svg, re.S)
            pages.append({"title": title.group(1).strip() if title else file.stem, "svg": svg})
        elif file.suffix.lower() == ".png":
            title = re.sub(r"^\d+[\s._-]*", "", file.stem)
            pages.append({"title": title, "image": data_uri("image/png", file.read_bytes())})
    return {"pages": pages} if pages else None


def read_text(folder):
    files = sorted(f for f in folder.iterdir()
                   if f.suffix.lower() in (".txt", ".md") and f.name.lower() not in SPECIAL)
    if not files:
        return "", ""
    lines = files[0].read_text(encoding="utf-8").strip().splitlines()
    title = ""
    if lines and lines[0].startswith("# "):
        title = lines.pop(0)[2:].strip()
    return title, "\n".join(lines).strip()


def read_coupon(file):
    lines = file.read_text(encoding="utf-8").strip().splitlines()
    title = lines.pop(0)[2:].strip() if lines and lines[0].startswith("# ") else "Gutschein"
    valid, rest = "", []
    for line in lines:
        if line.lower().startswith("gültig bis:"):
            valid = line.split(":", 1)[1].strip()
        else:
            rest.append(line)
    return {"title": title, "text": "\n".join(rest).strip(), "valid": valid}


def read_quiz(file, n):
    """Fragen sind durch Leerzeilen getrennt, Antworten beginnen mit "- ",
    die richtige mit "* ", eine Auflösung nach der Antwort mit "> "."""
    title, intro, outro, questions = "", [], [], []
    for block in re.split(r"\n\s*\n", file.read_text(encoding="utf-8").strip()):
        lines = [line.strip() for line in block.strip().splitlines()]
        if not title and not questions and lines[0].startswith("# "):
            title = lines.pop(0)[2:].strip()
            if not lines:
                continue
        answers = [line for line in lines if line[:2] in ("- ", "* ")]
        if not answers:
            (outro if questions else intro).append("\n".join(lines))
            continue
        text = " ".join(line for line in lines if line[:2] not in ("- ", "* ") and not line.startswith(">"))
        correct = [i for i, line in enumerate(answers) if line.startswith("* ")]
        if len(correct) != 1:
            sys.exit(f"Türchen {n}, Frage „{text}“: Genau eine Antwort braucht ein * davor.")
        questions.append({
            "q": text,
            "answers": [line[2:].strip() for line in answers],
            "correct": correct[0],
            "note": " ".join(line[1:].strip() for line in lines if line.startswith(">")),
        })
    if not questions:
        sys.exit(f"Türchen {n}: In quiz.txt wurden keine Fragen gefunden.")
    return {"title": title, "intro": "\n\n".join(intro), "questions": questions, "outro": "\n\n".join(outro)}


def read_puzzle(files, names):
    """puzzle.jpg wird zum Tausch-Puzzle. In puzzle.txt stehen Titel und Anleitung,
    alles ab der Zeile "Gelöst:" erscheint erst, wenn das Bild fertig ist."""
    photo = next((f for f in files if f.suffix.lower() in IMAGE and f.stem.lower() == PUZZLE), None)
    if not photo:
        return None
    title, intro, solved = read_intro(names.get("puzzle.txt"), "Puzzle")
    return {"title": title, "intro": intro, "solved": solved, "image": image_uri(photo)}


def read_intro(file, title, lines=None):
    """Liest Titel und Anleitung, alles ab der Zeile "Gelöst:" kommt in solved."""
    intro, solved = [], []
    if file or lines is not None:
        if lines is None:
            lines = file.read_text(encoding="utf-8").strip().splitlines()
        if lines and lines[0].startswith("# "):
            title = lines.pop(0)[2:].strip()
        target = intro
        for line in lines:
            if line.lower().startswith("gelöst:"):
                target = solved
                line = line.split(":", 1)[1]
            target.append(line)
    return title, "\n".join(intro).strip(), "\n".join(solved).strip()


def read_slider(folder):
    """Fotos aus slider/ werden zum Wisch-Slider, sortiert nach Dateiname.
    Ein Text mit gleichem Namen (z. B. 01.txt zu 01.jpg) erscheint unter dem Foto."""
    photos = sorted((f for f in folder.iterdir() if f.suffix.lower() in IMAGE), key=lambda f: f.name)
    slides = []
    for photo in photos:
        note = photo.with_suffix(".txt")
        caption = note.read_text(encoding="utf-8").strip() if note.exists() else ""
        slides.append({"image": image_uri(photo, 1400), "caption": caption})
    return {"slides": slides} if slides else None


def read_wordsearch(file):
    """wortsuche.txt: Titel, Anleitung, die Wörter als "- Wort: Hinweis" (oder "Wörter: A, B, C")
    und ab "Gelöst:" der Text danach."""
    lines = file.read_text(encoding="utf-8").strip().splitlines()
    labels, hints, rest = [], [], []
    for line in lines:
        if line.lower().startswith("wörter:"):
            labels += [w.strip() for w in line.split(":", 1)[1].split(",") if w.strip()]
            hints += [""] * (len(labels) - len(hints))
        elif line.startswith("- "):
            # "- Wort: Hinweis" (der Hinweis ist optional)
            word, _, hint = line[2:].partition(":")
            labels.append(word.strip())
            hints.append(hint.strip())
        else:
            rest.append(line)
    title, intro, solved = read_intro(None, "Wortsuche", rest)
    words = [re.sub(r"[^A-ZÄÖÜ]", "", w.upper().replace("ß", "SS")) for w in labels]
    if not words or not all(words):
        sys.exit(f"  ! {file}: Zeile \"Wörter: …\" fehlt oder enthält leere Wörter")
    return {"title": title, "intro": intro, "solved": solved, "words": words, "labels": labels, "hints": hints}


def read_memory(folder, names):
    """Fotos aus memory/ werden zu Memory-Paaren (quadratisch zugeschnitten).
    In memory.txt stehen Titel und Anleitung, ab "Gelöst:" der Text nach dem Spiel."""
    photos = sorted((f for f in folder.iterdir() if f.suffix.lower() in IMAGE), key=lambda f: f.name)
    if not photos:
        return None
    title, intro, solved = read_intro(names.get("memory.txt"), "Memory")
    return {"title": title, "intro": intro, "solved": solved, "cards": [face_uri(f, 400) for f in photos]}


def build_day(folder, n):
    files = sorted(f for f in folder.iterdir() if not f.name.startswith("."))
    names = {f.name.lower(): f for f in files}
    title, text = read_text(folder)
    images = [image_uri(f) for f in files
              if f.suffix.lower() in IMAGE and f.stem.lower() not in FACES and f.stem.lower() != PUZZLE]
    faces = {f.stem.lower(): face_uri(f) for f in files if f.suffix.lower() in IMAGE and f.stem.lower() in FACES}
    audio = [data_uri(AUDIO[f.suffix.lower()], f.read_bytes()) for f in files if f.suffix.lower() in AUDIO]
    coupon = read_coupon(names["gutschein.txt"]) if "gutschein.txt" in names else None
    # Rubbellos: ein Gutschein, der erst freigerubbelt werden muss
    scratch = read_coupon(names["rubbellos.txt"]) if "rubbellos.txt" in names else None
    quiz = read_quiz(names["quiz.txt"], n) if "quiz.txt" in names else None
    game = read_game(names["spiel.txt"], faces, n) if "spiel.txt" in names else None
    coloring = read_coloring(folder / "malbuch") if (folder / "malbuch").is_dir() else None
    puzzle = read_puzzle(files, names)
    memory = read_memory(folder / "memory", names) if (folder / "memory").is_dir() else None
    slider = read_slider(folder / "slider") if (folder / "slider").is_dir() else None
    wordsearch = read_wordsearch(names["wortsuche.txt"]) if "wortsuche.txt" in names else None
    if not (title or text or images or audio or coupon or quiz or game or coloring or puzzle or memory or slider or scratch or wordsearch):
        return None
    return {"title": title, "text": text, "images": images, "audio": audio, "coupon": coupon, "quiz": quiz,
            "game": game, "coloring": coloring, "puzzle": puzzle, "memory": memory, "slider": slider, "scratch": scratch, "wordsearch": wordsearch}


def update_version():
    """Schreibt eine Versionsnummer aus dem Inhalt von Code und Styles nach docs/version.json.
    Die Startseite hängt sie an die Dateien, damit Handys nie eine alte Version nutzen."""
    digest = hashlib.sha256()
    for file in sorted(ROOT.joinpath("docs").glob("*.js")) + [ROOT / "docs" / "style.css"]:
        digest.update(file.read_bytes())
    (ROOT / "docs" / "version.json").write_text(json.dumps({"v": digest.hexdigest()[:10]}))


def main():
    force = "--alle" in sys.argv
    if not CONTENT.exists():
        sys.exit("Kein content/-Ordner gefunden.")
    key = load_key()

    days = sorted((int(d.name), d) for d in CONTENT.iterdir()
                  if d.is_dir() and re.fullmatch(r"\d{1,2}", d.name) and 1 <= int(d.name) <= 24)
    for n, folder in days:
        out = OUT / f"{n:02d}.json"
        newest = max([folder.stat().st_mtime] + [f.stat().st_mtime for f in folder.rglob("*") if not f.name.startswith(".")])
        if not force and out.exists() and out.stat().st_mtime >= newest:
            continue
        day = build_day(folder, n)
        if day is None:
            print(f"  – Türchen {n} ist noch leer")
            continue
        out.write_text(json.dumps(encrypt(key, json.dumps(day))))
        print(f"  ✓ Türchen {n} verschlüsselt ({out.stat().st_size // 1024} KB)")
    update_version()
    print("Fertig.")


if __name__ == "__main__":
    main()
