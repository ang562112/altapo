"""미리보기 페이지 만들기: public/index.html + preview/mock.js -> preview/dist/index.html
서버 없이 열리는 가상 데이터 화면(실제 게시 없음)."""
import pathlib

root = pathlib.Path(__file__).resolve().parent.parent
page = (root / 'public' / 'index.html').read_text(encoding='utf-8')
mock = (root / 'preview' / 'mock.js').read_text(encoding='utf-8')
banner = ('<div style="background:#2a2140;color:#e9ddff;text-align:center;padding:8px 12px;font-size:13px">'
          '미리보기 화면입니다 · 가상 데이터이며 실제로 게시되지 않습니다 · 새로고침하면 처음 상태로 돌아갑니다</div>')
page = page.replace('<body>', '<body>\n' + banner, 1)
anchor = '<script>\nconst $ = (id)'
assert anchor in page
page = page.replace(anchor, '<script>\n' + mock + '\n</script>\n' + anchor, 1)
out = root / 'preview' / 'dist'
out.mkdir(exist_ok=True)
(out / 'index.html').write_text(page, encoding='utf-8')
print(out / 'index.html')
