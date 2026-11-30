#!/usr/bin/env python3
"""Build a minimal EPUB with an embedded cover, to reproduce and verify "shelf cover display".

Why this script exists: the cover path (foliate getCover -> written into covers/ -> <img> on the render
side) is only visible by running a real EPUB through it — hand-made fake data does not reach it.

The body text is an **excerpt** of the Diamond Sutra (姚秦鸠摩罗什译本), only the opening plus a few
widely known four-line gathas — not the full text; this file is test material, not scripture to read.
The cover image is a real file from the repo: src/runtime/assets/icon.png — nothing is drawn by hand.

Usage: python code/make-jingang-epub.py
Output: src/apps/airship-reader/tests/fixtures/金刚经.epub
"""

import io
import os
import zipfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, 'src', 'apps', 'airship-reader', 'tests', 'fixtures', '金刚经.epub')
COVER = os.path.join(REPO, 'src', 'runtime', 'assets', 'icon.png')

BOOK_ID = 'urn:uuid:6b9d2f4a-1f0e-4c1a-9d3b-0d6e2f7a1b55'
TITLE = '金刚经（测试节选）'
AUTHOR = '鸠摩罗什译（节选）'

# Excerpt: the opening + the three most widely circulated passages. Test text only.
CHAPTERS = [
    (
        '开篇',
        [
            '如是我闻。一时佛在舍卫国祇树给孤独园。与大比丘众千二百五十人俱。',
            '尔时世尊食时，著衣持钵，入舍卫大城乞食。于其城中次第乞已，还至本处。',
            '饭食讫，收衣钵，洗足已，敷座而坐。',
        ],
    ),
    (
        '四相',
        [
            '佛告须菩提："诸菩萨摩诃萨应如是降伏其心：所有一切众生之类，若卵生、若胎生、若湿生、若化生，'
            '若有色、若无色、若有想、若无想、若非有想非无想，我皆令入无余涅槃而灭度之。"',
            '如是灭度无量无数无边众生，实无众生得灭度者。',
            '何以故？须菩提！若菩萨有我相、人相、众生相、寿者相，即非菩萨。',
        ],
    ),
    (
        '虚妄相',
        [
            '凡所有相，皆是虚妄。若见诸相非相，即见如来。',
        ],
    ),
    (
        '末后四句偈',
        [
            '一切有为法，如梦幻泡影，如露亦如电，应作如是观。',
            '若以色见我，以音声求我，是人行邪道，不能见如来。',
        ],
    ),
]

MIMETYPE = 'application/epub+zip'

CONTAINER = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""

STYLE = """@page { margin: 1.2em; }
body { font-family: serif; line-height: 1.8; }
h1 { font-size: 1.3em; text-align: center; }
p { text-indent: 2em; margin: 0 0 .6em; }
"""


def xhtml(title: str, paras: list[str]) -> str:
    body = '\n'.join(f'    <p>{p}</p>' for p in paras)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<!DOCTYPE html>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN">\n'
        '<head><title>' + title + '</title><link rel="stylesheet" type="text/css" href="style.css"/></head>\n'
        '<body>\n  <h1>' + title + '</h1>\n' + body + '\n</body>\n</html>\n'
    )


def opf(items: list[tuple[str, str, str, str]]) -> str:
    """items: (id, href, media-type, properties)"""
    manifest = '\n'.join(
        f'    <item id="{i}" href="{h}" media-type="{m}"{f' properties="{p}"' if p else ''}/>' for i, h, m, p in items
    )
    spine = '\n'.join(f'    <itemref idref="{i}"/>' for i, h, m, p in items if h.startswith('ch'))
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">{BOOK_ID}</dc:identifier>
    <dc:title>{TITLE}</dc:title>
    <dc:creator id="creator">{AUTHOR}</dc:creator>
    <dc:language>zh-CN</dc:language>
    <meta property="dcterms:modified">2026-11-06T00:00:00Z</meta>
    <!-- Cover: EPUB3 uses properties, EPUB2 uses meta name="cover"; both are written so foliate finds it either way -->
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="cover-image" href="images/cover.png" media-type="image/png" properties="cover-image"/>
{manifest}
  </manifest>
  <spine toc="ncx">
{spine}
  </spine>
</package>
"""


def nav(chapters: list[tuple[str, str]]) -> str:
    lis = '\n'.join(f'      <li><a href="ch{n:02d}.xhtml">{t}</a></li>' for n, (t, _) in enumerate(chapters, 1))
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN">
<head><title>{TITLE}</title></head>
<body>
  <nav epub:type="toc"><ol>
{lis}
  </ol></nav>
</body>
</html>
"""


def ncx(chapters: list[tuple[str, str]]) -> str:
    points = '\n'.join(
        f"""    <navPoint id="np{n}" playOrder="{n}">
      <navLabel><text>{t}</text></navLabel><content src="ch{n:02d}.xhtml"/>
    </navPoint>"""
        for n, (t, _) in enumerate(chapters, 1)
    )
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="{BOOK_ID}"/></head>
  <docTitle><text>{TITLE}</text></docTitle>
  <navMap>
{points}
  </navMap>
</ncx>
"""


def build() -> None:
    chapters = [(t, ps) for t, ps in CHAPTERS]
    items = []
    for n, (t, _) in enumerate(chapters, 1):
        items.append((f'ch{n:02d}', f'ch{n:02d}.xhtml', 'application/xhtml+xml', ''))

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(COVER, 'rb') as f:
        cover_bytes = f.read()

    with zipfile.ZipFile(OUT, 'w') as z:
        # mimetype must be the first entry, stored uncompressed, or some readers refuse the file
        z.writestr(zipfile.ZipInfo('mimetype'), MIMETYPE)
        z.writestr('META-INF/container.xml', CONTAINER)
        z.writestr('OEBPS/content.opf', opf(items))
        z.writestr('OEBPS/toc.ncx', ncx(chapters))
        z.writestr('OEBPS/nav.xhtml', nav(chapters))
        z.writestr('OEBPS/style.css', STYLE)
        z.writestr('OEBPS/images/cover.png', io.BytesIO(cover_bytes).read())
        for n, (t, ps) in enumerate(chapters, 1):
            z.writestr(f'OEBPS/ch{n:02d}.xhtml', xhtml(t, ps))

    print(f'generated {OUT}  {os.path.getsize(OUT)} bytes, {len(chapters)} sections, cover {len(cover_bytes)} bytes')


if __name__ == '__main__':
    build()
