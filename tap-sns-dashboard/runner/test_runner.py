"""실행기 단위 테스트: python3 -m unittest runner/test_runner.py"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import runner as R  # noqa: E402


class T(unittest.TestCase):
    def test_classify(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            self.assertEqual(R.classify(d)[0], None)
            (d / "a.mp4").write_bytes(b"x")
            self.assertEqual(R.classify(d)[0], "reel")
            (d / "b.jpg").write_bytes(b"x")
            self.assertIn("섞여", R.classify(d)[2])
            (d / "a.mp4").unlink()
            self.assertEqual(R.classify(d)[0], "photo")
            (d / "c.png").write_bytes(b"x")
            (d / "memo.txt").write_text("메모", encoding="utf-8")
            k, files, _ = R.classify(d)
            self.assertEqual((k, [f.name for f in files]), ("carousel", ["b.jpg", "c.png"]))

    def test_x_fit(self):
        self.assertEqual(R.x_len("ab한"), 4)
        long = "서울 야경 " * 60 + "#korea #seoul #night"
        out = R.fit_x(long)
        self.assertLessEqual(R.x_len(out), 270)
        self.assertIn("#korea", out)

    def test_finish_caption(self):
        cap = {"bannedWords": ["최고"], "fixedLine": "더 보기는 프로필 링크", "fixedTags": ["#korea", "#seoul"]}
        out = R.finish_caption("최고의 야경\n\n#seoul", cap, "ig")
        self.assertNotIn("최고", out)
        self.assertIn("더 보기는 프로필 링크", out)
        self.assertEqual(out.count("#seoul"), 1)
        self.assertIn("#korea", out)

    def test_parse_json_and_num(self):
        self.assertEqual(R.parse_json('설명\n```json\n{"status":"ok","url":"u"}\n```')["status"], "ok")
        self.assertEqual(R.num("1.2만"), 12000)
        self.assertEqual(R.num("3,456"), 3456)
        self.assertEqual(R.num("2.5K"), 2500)
        self.assertIsNone(R.num(None))

    def test_norm_post(self):
        known = {"https://www.instagram.com/p/abc": {"topic": "음식", "hook": "공감", "kind": "reel"}}
        p = R.norm_post({"date": "2026-12-05", "format": "video", "title": "t", "url": "https://www.instagram.com/p/abc/",
                         "reach": "1.5천", "skipRate": 42}, "ig", known)
        self.assertEqual((p["topic"], p["format"], p["reach"], p["skipRate"]), ("음식", "reel", 1500, 0.42))
        self.assertIsNone(R.norm_post({"date": "bad"}, "ig", {}))


if __name__ == "__main__":
    unittest.main()
