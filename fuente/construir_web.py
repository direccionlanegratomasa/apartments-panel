import os, sys
base = os.path.dirname(os.path.abspath(__file__))
html = open(os.path.join(base, 'plantilla_web.html')).read()
html = html.replace('/*FUENTES*/', open(os.path.join(base, 'fuentes.css')).read()).replace('/*BASE*/', open(os.path.join(base, 'base.css')).read()).replace('__API__', sys.argv[1])
open(sys.argv[2], 'w').write(html); print('ok', len(html))
