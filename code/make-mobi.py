#!/usr/bin/env python3
"""Build a real MOBI to close the TD-011 gap of "there is no MOBI sample to verify with".

The body text is the full 81-chapter collated edition of the Daodejing (道德经), taken from
zh.wikisource (fetched 2026-11-06, collation templates stripped, main text only), and it ships with
the fixture at `src/apps/airship-reader/tests/fixtures/道德经.txt`.

The format layer is not written from memory: every field was checked against the positions actually
read by `PDB_HEADER / PALMDOC_HEADER / MOBI_HEADER / EXTH_HEADER` in `node_modules/foliate-js/mobi.js` —
the reader's MOBI path is that very parser, so getting it right is what makes the verification count.
The plainest tier is deliberately chosen:

- `compression = 1` (uncompressed), `encryption = 0`, `trailingFlags = 0`: the parser maps these to
  `f => f` and "delete no trailing bytes", removing two places that could go wrong;
- `encoding = 65001` (UTF-8), `localeLanguage = 4` (zh);
- `version = 1` and EXTH writes no 121 boundary → the MOBI6 path, not KF8;
- one `<mbp:pagebreak/>` before each chapter: MOBI6 splits sections on it, so 81 chapters become 81
  sections and page-turning and progress really run;
- text is cut into records at 4096 bytes (cutting mid-character is fine: the parser concatenates all
  text records into one block before decoding).

Usage: python code/make-mobi.py
Output: src/apps/airship-reader/tests/fixtures/道德经.mobi
"""

import os
import struct

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIXTURES = os.path.join(REPO, 'src', 'apps', 'airship-reader', 'tests', 'fixtures')
TEXT = os.path.join(FIXTURES, '道德经.txt')
OUT = os.path.join(FIXTURES, '道德经.mobi')

TITLE = '道德經（老子匯校版）'
AUTHOR = '老子（zh.wikisource 匯校版）'
DESCRIPTION = '測試樣本：全本八十一章，剥掉校勘模板只留主文。'

RECORD_SIZE = 4096
MOBI_HEADER_LEN = 248  # must hold up to indx(244)+4; the parser reads fields inside exactly this range


def u8(text: str) -> bytes:
    return text.encode('utf-8')


def exth_record(kind: int, value: bytes) -> bytes:
    """One EXTH record: length includes the 8-byte header, and no padding between records.

    Written against `getEXTH` in `mobi.js`, not an impression of the spec: it does
    `data = slice(offset+8, offset+length)` and `offset += length` — the length includes the header, and
    it **never skips padding bytes**. So no padding is added here at all: adding it would either misalign
    the next record or read spaces into the author name.
    """
    return struct.pack('>II', kind, 8 + len(value)) + value


def html_body() -> str:
    """Body text → HTML with one section per chapter (MOBI6 splits sections on `<mbp:pagebreak/>`)

    The first page is the title page, not an empty section: pagebreak only goes "before the next
    section"; one at the very front would cut out a blank page holding only the document head — what you
    would really see when opening the book (the first version tripped on this).
    """
    with open(TEXT, encoding='utf-8') as f:
        lines = [line.strip() for line in f.read().split('\n')]

    parts = [f'<h1>{TITLE}</h1>', f'<p>{AUTHOR}</p>']
    chapters = 0
    for line in lines:
        if not line:
            continue
        if line in ('道經', '德經'):
            parts.append(f'<mbp:pagebreak/><h1>{line}</h1>')
        elif line.startswith('第') and line.endswith('章') and len(line) <= 5:
            parts.append(f'<mbp:pagebreak/><h2>{line}</h2>')
            chapters += 1
        else:
            parts.append(f'<p>{line}</p>')
    html = (
        '<html><head><title>' + TITLE + '</title>'
        '<meta http-equiv="Content-Type" content="text/html; charset=utf-8"/></head><body>'
        + ''.join(parts) + '</body></html>'
    )
    return html, chapters


def main() -> None:
    html, chapters = html_body()
    raw = u8(html)
    text_records = [raw[i:i + RECORD_SIZE] for i in range(0, len(raw), RECORD_SIZE)]
    num_text = len(text_records)

    # --- build EXTH first: the MOBI header computes the title offset from its total length ---
    exth_records = b''.join([
        exth_record(100, u8(AUTHOR)),
        exth_record(103, u8(DESCRIPTION)),
        exth_record(106, u8('2026-11-06')),
        exth_record(109, u8('公有领域')),
    ])
    exth = b'EXTH' + struct.pack('>II', 12 + len(exth_records), 4) + exth_records

    title_bytes = u8(TITLE)
    title_offset = 16 + MOBI_HEADER_LEN + len(exth)

    rec0 = bytearray(16 + MOBI_HEADER_LEN)

    def put(at: int, value: bytes) -> None:
        rec0[at:at + len(value)] = value

    # PalmDOC header (offsets 0..16)
    put(0 + 0, struct.pack('>H', 1))                    # compression: 1 = uncompressed
    put(0 + 4, struct.pack('>I', len(raw)))             # textLength (byte count before any compression)
    put(0 + 8, struct.pack('>H', num_text))             # numTextRecords
    put(0 + 10, struct.pack('>H', RECORD_SIZE))         # recordSize
    put(0 + 12, struct.pack('>H', 0))                   # encryption: 0
    put(0 + 14, struct.pack('>H', 0))                   # unused

    # MOBI header (starts at offset 16; field offsets cross-checked against MOBI_HEADER in mobi.js)
    o = 16
    put(o + 0, b'MOBI')                                 # magic
    put(o + 4, struct.pack('>I', MOBI_HEADER_LEN))      # length
    put(o + 8, struct.pack('>I', 2))                    # type: 2 = MOBI book
    put(o + 12, struct.pack('>I', 65001))               # encoding: UTF-8
    put(o + 16, struct.pack('>I', 0))                   # uid
    put(o + 20, struct.pack('>I', 1))                   # version: 1 (<8 → MOBI6, not KF8)
    put(o + 68, struct.pack('>I', title_offset))        # titleOffset
    put(o + 72, struct.pack('>I', len(title_bytes)))    # titleLength
    put(o + 78, bytes([2]))                             # localeRegion
    put(o + 79, bytes([4]))                             # localeLanguage: 4 = zh
    put(o + 92, struct.pack('>I', 1 + num_text))        # resourceStart (this book has no resources)
    put(o + 96, struct.pack('>I', 0))                   # huffcdic
    put(o + 100, struct.pack('>I', 0))                  # numHuffcdic
    put(o + 112, struct.pack('>I', 0x40))               # exthFlag: bit6 set
    put(o + 224, struct.pack('>I', 0))                  # trailingFlags: no trailing bytes
    put(o + 228, struct.pack('>I', 0))                  # indx: no index built

    record0 = bytes(rec0) + exth + title_bytes

    # --- assemble the file: 78-byte PDB header + record table (8 bytes each) + the records ---
    all_records = [record0] + text_records
    offsets = []
    pos = 78 + len(all_records) * 8
    for rec in all_records:
        offsets.append(pos)
        pos += len(rec)

    header = bytearray(78)
    name = u8(TITLE)[:31]
    header[0:len(name)] = name
    header[60:64] = b'BOOK'                              # with creator this spells 'BOOKMOBI'
    header[64:68] = b'MOBI'
    header[76:78] = struct.pack('>H', len(all_records))

    out = bytearray(header)
    for off in offsets:
        out += struct.pack('>I', off) + b'\x00\x00\x00\x00'
    for rec in all_records:
        out += rec

    with open(OUT, 'wb') as f:
        f.write(out)

    print(f'generated {OUT} ({len(out)} bytes)')
    print(f'body HTML {len(raw)} bytes -> {num_text} text records (<= {RECORD_SIZE} each); {chapters} chapter sections')


if __name__ == '__main__':
    main()
