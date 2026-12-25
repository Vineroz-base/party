import csv
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "import-somethings-missing.py"
FIELDS = ["id", "round", "type", "image", "revealImage", "text", "answer",
          "choiceA", "choiceB", "choiceC", "correctChoice"]
HINT_FIELDS = FIELDS + ["artist", "song"]


def rows():
    questions = [
        {"id": f"q{n}", "round": str(n), "type": "text", "text": "猜＿＿，\n下一行",
         "answer": "答案,一", "choiceA": "答案,一", "choiceB": "二", "choiceC": "三", "correctChoice": "A"}
        for n in range(1, 5)
    ]
    return questions + [
        {"id": "final", "round": "final", "type": "image",
         "image": "questions/images/final-01-placeholder.svg",
         "revealImage": f"questions/images/r4-q{n + 1:02}-placeholder.svg" if n != 2 else "",
         "answer": f"項目{n}"}
        for n in range(6)
    ]


class ImportTest(unittest.TestCase):
    def run_import(self, entries, fields=FIELDS):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "in.csv"
            target = Path(directory) / "out.json"
            target.write_text("unchanged", encoding="utf-8")
            with source.open("w", encoding="utf-8-sig", newline="") as stream:
                writer = csv.DictWriter(stream, fieldnames=fields)
                writer.writeheader()
                writer.writerows(entries)
            result = subprocess.run([sys.executable, str(SCRIPT), str(source), "--output", str(target)],
                                    capture_output=True, text=True, encoding="utf-8")
            return result, target.read_text(encoding="utf-8")

    def test_valid_bom_quoted_chinese_and_final(self):
        result, output = self.run_import(rows())
        self.assertEqual(result.returncode, 0, result.stderr)
        bank = json.loads(output)
        self.assertEqual(bank["rounds"]["1"][0]["answer"], "答案,一")
        self.assertIn("\n", bank["rounds"]["1"][0]["text"])
        self.assertEqual(bank["rounds"]["1"][0]["correctChoice"], 0)
        self.assertEqual(len(bank["final"]["items"]), 6)
        self.assertEqual(bank["final"]["itemRevealImages"], [
            f"questions/images/r4-q{n + 1:02}-placeholder.svg" if n != 2 else "" for n in range(6)
        ])
        self.assertNotIn("revealImage", bank["final"])

    def test_optional_r3_artist_and_song_hints(self):
        entries = rows()
        entries[2]["artist"] = "陳奕迅"
        entries[2]["song"] = "單車"
        result, output = self.run_import(entries, HINT_FIELDS)
        self.assertEqual(result.returncode, 0, result.stderr)
        bank = json.loads(output)
        self.assertEqual(bank["rounds"]["3"][0]["artist"], "陳奕迅")
        self.assertEqual(bank["rounds"]["3"][0]["song"], "單車")

    def test_invalid_inputs_do_not_overwrite(self):
        variants = []
        data = rows(); data[1]["id"] = data[0]["id"]; variants.append(data)
        data = rows(); data[0]["choiceB"] = ""; variants.append(data)
        data = rows(); data[0]["correctChoice"] = "D"; variants.append(data)
        data = rows(); data[-1]["revealImage"] = "missing.svg"; variants.append(data)
        data = rows(); data[-1]["image"] = "questions/images/r4-q02-placeholder.svg"; variants.append(data)
        variants.append(rows()[:-1])
        for entries in variants:
            with self.subTest(entries=entries):
                result, output = self.run_import(entries)
                self.assertNotEqual(result.returncode, 0)
                self.assertTrue(result.stderr.startswith("Import failed:"))
                self.assertEqual(output, "unchanged")


if __name__ == "__main__":
    unittest.main()
