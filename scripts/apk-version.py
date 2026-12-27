#!/usr/bin/env python3
"""قراءة versionName/versionCode/package من جوه APK — من الـAndroidManifest
الملفوف (binary XML) نفسه، مش من اسم الملف ولا من اللوج.

الاستخدام:
    python3 scripts/apk-version.py path/to/app.apk
    python3 scripts/apk-version.py --json app.apk
"""
import json
import struct
import sys
import zipfile

RES_STRING_POOL = 0x0001
RES_XML = 0x0003
RES_XML_START_ELEMENT = 0x0102
RES_XML_RESOURCE_MAP = 0x0180

TYPE_REFERENCE = 0x01
TYPE_STRING = 0x03
TYPE_INT_DEC = 0x10
TYPE_INT_HEX = 0x11


def _read_strings(data, start, size):
    count, _style_count, flags, strings_start, _styles_start = struct.unpack_from(
        "<IIIII", data, start + 8
    )
    utf8 = bool(flags & (1 << 8))
    offsets = struct.unpack_from("<%dI" % count, data, start + 28)
    strings = []
    for off in offsets:
        p = start + strings_start + off
        if utf8:
            # طولين (utf16 ثم utf8) بترميز متغيّر
            n = data[p]
            p += 2 if (n & 0x80) else 1
            n = data[p]
            if n & 0x80:
                n = ((n & 0x7F) << 8) | data[p + 1]
                p += 2
            else:
                p += 1
            strings.append(data[p:p + n].decode("utf-8", "replace"))
        else:
            n = struct.unpack_from("<H", data, p)[0]
            p += 2
            if n & 0x8000:
                n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", data, p)[0]
                p += 2
            strings.append(data[p:p + n * 2].decode("utf-16-le", "replace"))
    return strings


def parse_manifest(data):
    """بيرجّع dict فيه package/versionName/versionCode من أول start element."""
    strings = []
    res_map = []
    pos = 8  # بعد رأس الـXML chunk
    while pos + 8 <= len(data):
        ctype, header_size, size = struct.unpack_from("<HHI", data, pos)
        if size < 8:
            break
        chunk = data[pos:pos + size]
        if ctype == RES_STRING_POOL:
            strings = _read_strings(data, pos, size)
        elif ctype == RES_XML_RESOURCE_MAP:
            n = (size - header_size) // 4
            res_map = list(struct.unpack_from("<%dI" % n, data, pos + header_size))
        elif ctype == RES_XML_START_ELEMENT:
            # <manifest ...> هو أول عنصر
            ext = pos + header_size
            _ns, name_idx, attr_start, attr_size, attr_count = struct.unpack_from(
                "<IIHHH", data, ext
            )
            tag = strings[name_idx] if name_idx < len(strings) else ""
            if tag != "manifest":
                pos += size
                continue
            out = {"tag": tag, "attrs": {}}
            base = ext + attr_start
            for i in range(attr_count):
                a = base + i * attr_size
                ns_i, name_i, raw_i, _tsize, _res0, dtype, dval = struct.unpack_from(
                    "<IIIHBBI", data, a
                )
                aname = strings[name_i] if name_i < len(strings) else ""
                if not aname and name_i < len(res_map):
                    aname = {
                        0x0101021B: "versionCode",
                        0x0101021C: "versionName",
                    }.get(res_map[name_i], "attr_0x%08x" % res_map[name_i])
                if dtype == TYPE_STRING:
                    value = strings[dval] if dval < len(strings) else ""
                elif dtype in (TYPE_INT_DEC, TYPE_INT_HEX):
                    value = dval
                elif dtype == TYPE_REFERENCE:
                    value = "ref:0x%08x" % dval
                else:
                    value = raw_i if raw_i != 0xFFFFFFFF else dval
                out["attrs"][aname] = value
            return out
        pos += size
    raise SystemExit("مفيش <manifest> في الملف")


def read_apk(path):
    with zipfile.ZipFile(path) as z:
        data = z.read("AndroidManifest.xml")
    m = parse_manifest(data)
    a = m["attrs"]
    return {
        "package": a.get("package", ""),
        "versionName": a.get("versionName", ""),
        "versionCode": a.get("versionCode", ""),
        "file": path,
    }


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        raise SystemExit(__doc__)
    info = read_apk(args[0])
    if "--json" in sys.argv:
        print(json.dumps(info, ensure_ascii=False))
    else:
        print(f"package={info['package']} versionName={info['versionName']} versionCode={info['versionCode']}")
