# Emmas Adventskalender 2026

Ein Adventskalender fürs Handy. Alle Inhalte sind mit einem Passwort verschlüsselt, das nur Emma kennt.
Online liegt nur unlesbarer Datensalat. Jedes Türchen öffnet sich erst an seinem Tag.

## Ein Türchen füllen

1. Leg einen Ordner `content/NN/` an (z. B. `content/5/` für den 5. Dezember).
2. Hinein kommen:
   - `text.txt`: Die erste Zeile mit `# ` wird zur Überschrift. Leerzeilen trennen Absätze.
   - Fotos (`.jpg`, `.png`, `.heic`, `.gif`): Sie werden automatisch verkleinert.
   - Sprachnachrichten (`.m4a`, `.mp3`), optional.
   - `gutschein.txt`: wird als Ticket angezeigt (Vorlage in `vorlagen/`).
   - `quiz.txt`: ein Quiz mit mehreren Fragen (Vorlage in `vorlagen/`).
     Antworten beginnen mit `- `, die richtige mit `* `, eine Auflösung mit `> `.

   Alles lässt sich kombinieren, z. B. ein Foto mit Text und Gutschein am selben Tag.
3. Im Terminal ausführen:
   ```sh
   ./tuerchen
   ```
   Beim ersten Mal legst du dort das Passwort für Emma fest. Danach musst du es jedes Mal eingeben.
   Verschlüsselt werden nur neue oder geänderte Türchen.
4. Hochladen:
   ```sh
   git add docs && git commit -m "Türchen 5" && git push
   ```
   Nach etwa 1 Minute ist das Türchen online.

Der Ordner `content/` wird **nie** hochgeladen (siehe `.gitignore`).

## Lokal ansehen

```sh
python3 -m http.server -d docs 8000
```

Dann <http://localhost:8000/?heute=2026-12-05> öffnen. Mit `?heute=` kannst du ein Datum vorspielen,
das funktioniert aber nur auf deinem Rechner.

## Gut zu wissen

- Das Passwort lässt sich nicht nachträglich ändern, ohne alles neu zu verschlüsseln.
  Also gut merken!
- Emmas Handy merkt sich das Passwort nach der ersten Eingabe.
- Ein Türchen ohne Inhalt zeigt „wird noch gefüllt“. Du musst also nur einen Tag voraus sein.
