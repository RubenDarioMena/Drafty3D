import pathlib
r=pathlib.Path(__file__).parent; s=r/'src'
shell=(s/'shell.html').read_text(); css=(s/'style.css').read_text()
js='\n'.join((s/f).read_text() for f in ['core.js','app.js','designs.js'])
out=r/'cad-mobile-ui'; out.mkdir(exist_ok=True)
base=shell.replace('/*CSS*/',css).replace('/*JS*/',js)
(out/'index.html').write_text(base.replace('/*DEFAULT*/','dock'))
for i,d in enumerate(['dock','ring','sequence','bare','atlas'],1):
    (out/f'0{i}-{d}.html').write_text(base.replace('/*DEFAULT*/',d))
print('ok', len(base))
