import struct, sys
from pathlib import Path

MAGIC = 0xfeedfacf
LC_BUILD_VERSION = 0x32


def patch_file(path: Path):
    try:
        b = bytearray(path.read_bytes())
    except Exception:
        return
    if len(b) < 32 or struct.unpack_from("<I", b, 0)[0] != MAGIC:
        return
    ncmds = struct.unpack_from("<I", b, 16)[0]
    off = 32
    changed = False
    for _ in range(ncmds):
        cmd, cs = struct.unpack_from("<II", b, off)
        if cmd == LC_BUILD_VERSION:
            struct.pack_into("<I", b, off + 8, 7)
            changed = True
        off += cs
    if changed:
        path.write_bytes(b)
        print("patched", path)


def main():
    root = Path(sys.argv[1])
    for p in root.rglob("*"):
        if p.is_file():
            patch_file(p)


if __name__ == "__main__":
    main()
