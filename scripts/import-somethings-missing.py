#!/usr/bin/env python3
"""Convert a UTF-8 CSV question bank to the game's JSON format."""

import argparse
import csv
import json
import os
from pathlib import Path
import tempfile

ROOT = Path(__file__).resolve().parent.parent
COLUMNS = ("id", "round", "type", "image", "revealImage", "text", "answer",
           "choiceA", "choiceB", "choiceC", "correctChoice")
HINT_COLUMNS = ("artist", "song")
HINTED_COLUMNS = COLUMNS + HINT_COLUMNS


def fail(line, message):
    raise ValueError(f"CSV line {line}: {message}")


def image_path(value, line, field):
    if not value:
        return
    path = Path(value)
    if path.is_absolute() or "\\" in value or ".." in path.parts:
        fail(line, f"{field} must be a repository-relative path using /")
    resolved = (ROOT / path).resolve()
    if not resolved.is_relative_to(ROOT) or not resolved.is_file():
        fail(line, f"{field} file does not exist in the repository: {value}")


def convert(source):
    rounds = {str(n): [] for n in range(1, 5)}
    seen = set()
    final = None
    final_metadata = None
    with source.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        if reader.fieldnames not in (list(COLUMNS), list(HINTED_COLUMNS)):
            raise ValueError("CSV header must be exactly: " + ",".join(COLUMNS) +
                             " or include optional: " + ",".join(HINT_COLUMNS))
        for row in reader:
            line = reader.line_num
            if None in row or any(value is None for value in row.values()):
                fail(line, "wrong number of columns")
            row = {key: value.strip() for key, value in row.items()}
            if not any(row.values()):
                continue
            ident, rnd = row["id"], row["round"].lower()
            kind = row["type"].lower() or "image"
            if not ident or rnd not in (*rounds, "final", "5"):
                fail(line, "id and round (1–4 or final) are required")
            if kind not in ("image", "text"):
                fail(line, "type must be image or text")
            if not row["answer"]:
                fail(line, "answer is required")
            if kind == "image" and (not row["image"] or row["text"]):
                fail(line, "image questions require image and must not contain text")
            if kind == "text" and (not row["text"] or row["image"] or "＿＿" not in row["text"]):
                fail(line, "text questions require text containing ＿＿ and no image")
            image_path(row["image"], line, "image")
            image_path(row["revealImage"], line, "revealImage")
            item = {"id": ident, "type": kind}
            for name in ("image", "text"):
                if row[name]:
                    item[name] = row[name]
            choices = [row["choiceA"], row["choiceB"], row["choiceC"]]
            if rnd in ("final", "5"):
                if any(choices) or row["correctChoice"]:
                    fail(line, "Final rows cannot contain choices")
                if kind == "text" and row["revealImage"]:
                    fail(line, "Final item overlays require an image question")
                if kind == "text" and row["text"].count("＿＿") != 6:
                    fail(line, "a text Final requires exactly six ＿＿ placeholders")
                if final is None:
                    if ident in seen:
                        fail(line, f"duplicate id {ident}")
                    seen.add(ident)
                    final_metadata = item
                    final = {**item, "items": [], "itemRevealImages": []}
                elif item != final_metadata:
                    fail(line, "all six Final rows must have identical id and question metadata")
                final["items"].append(row["answer"])
                final["itemRevealImages"].append(row["revealImage"])
                if len(final["items"]) > 6:
                    fail(line, "Final must have exactly six rows")
                continue
            if ident in seen:
                fail(line, f"duplicate id {ident}")
            seen.add(ident)
            if row["revealImage"]:
                item["revealImage"] = row["revealImage"]
            item["answer"] = row["answer"]
            if rnd == "3":
                if row.get("artist"):
                    item["artist"] = row["artist"]
                if row.get("song"):
                    item["song"] = row["song"]
            if any(choices) or row["correctChoice"]:
                if not all(choices) or len({c.casefold() for c in choices}) != 3:
                    fail(line, "supply three distinct nonempty choices or leave all choices empty")
                choice = row["correctChoice"].upper()
                if choice not in ("A", "B", "C"):
                    fail(line, "correctChoice must be A, B or C when choices are present")
                item["correctChoice"] = "ABC".index(choice)
                item["choices"] = choices
            else:
                item["choices"] = []
            rounds[rnd].append(item)
    if not final or len(final["items"]) != 6:
        raise ValueError("Final must have exactly six rows with shared metadata")
    missing = [key for key, items in rounds.items() if not items]
    if missing:
        raise ValueError("Each round needs at least one question; missing: " + ", ".join(missing))
    return {"schemaVersion": 1, "rounds": rounds, "final": final}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="UTF-8 CSV exported from Excel")
    parser.add_argument("--output", type=Path, default=ROOT / "questions" / "questions.json")
    args = parser.parse_args()
    try:
        result = convert(args.csv)
        target = args.output.resolve()
        if target == args.csv.resolve():
            raise ValueError("output must not overwrite the CSV input")
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n",
                                         dir=target.parent, delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(result, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        try:
            os.replace(temporary, target)
        finally:
            temporary.unlink(missing_ok=True)
    except (ValueError, OSError, csv.Error, UnicodeError) as error:
        parser.exit(1, f"Import failed: {error}\n")
    print(f"Imported questions to {target}")


if __name__ == "__main__":
    main()
