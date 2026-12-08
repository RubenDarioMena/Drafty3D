# Inline the Vite build into one self-contained page (the artifact frame is sandboxed).
import pathlib, re
d = pathlib.Path(__file__).parent / 'dist'
html = (d / 'index.html').read_text()
def js(m):
    code = (d / m.group(1)).read_text().replace('</script', '<\\/script')
    return '<script type="module">' + code + '</script>'
def css(m):
    return '<style>' + (d / m.group(1)).read_text() + '</style>'
html = re.sub(r'<script type="module" crossorigin src="\./([^"]+)"></script>', js, html)
html = re.sub(r'<link rel="stylesheet" crossorigin href="\./([^"]+)">', css, html)
assert 'src="./assets' not in html and 'href="./assets' not in html
out = pathlib.Path(__file__).parent / 'glyph.html'
out.write_text(html)
print(out, len(html))
