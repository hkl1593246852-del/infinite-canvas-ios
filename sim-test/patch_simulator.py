import struct, sys, json
from pathlib import Path

MAGIC = 0xfeedfacf
LC_SEGMENT_64 = 0x19
LC_VERSION_MIN_IPHONEOS = 0x25
LC_SOURCE_VERSION = 0x2a
LC_BUILD_VERSION = 0x32
LC_LOAD_DYLIB = 0x0c
LC_LOAD_WEAK_DYLIB = 0x80000018


def first_data_offset(b, ncmds, sizeofcmds):
    off = 32
    best = None
    for _ in range(ncmds):
        cmd, cs = struct.unpack_from("<II", b, off)
        if cmd == LC_SEGMENT_64:
            nsects = struct.unpack_from("<I", b, off + 64)[0]
            so = off + 72
            for _ in range(nsects):
                size = struct.unpack_from("<Q", b, so + 40)[0]
                fileoff = struct.unpack_from("<I", b, so + 48)[0]
                if size > 0 and fileoff > 0:
                    best = fileoff if best is None else min(best, fileoff)
                so += 80
        off += cs
    return best if best is not None else 32 + sizeofcmds


def disable_sections(b, names):
    ncmds = struct.unpack_from("<I", b, 16)[0]
    off = 32
    hit = []
    for _ in range(ncmds):
        cmd, cs = struct.unpack_from("<II", b, off)
        if cmd == LC_SEGMENT_64:
            nsects = struct.unpack_from("<I", b, off + 64)[0]
            so = off + 72
            for _ in range(nsects):
                name = b[so:so + 16].split(b"\0", 1)[0].decode("latin1")
                if name in names:
                    struct.pack_into("<Q", b, so + 40, 0)
                    hit.append(name)
                so += 80
        off += cs
    return hit


def weak_swift_imports(b):
    # find ordinals of Swift libs (1-based in LC_LOAD_DYLIB order)
    ncmds = struct.unpack_from("<I", b, 16)[0]
    off = 32
    dylib_ord = 0
    swift_ords = set()
    fixup_cmd = None
    for _ in range(ncmds):
        cmd, cs = struct.unpack_from("<II", b, off)
        if cmd in (0x0c, 0x80000018, 0x1f, 0x8000001f, 0x20, 0x80000023):
            dylib_ord += 1
            nameoff = struct.unpack_from("<I", b, off + 8)[0]
            start = off + nameoff
            end = b.find(b"\0", start)
            name = b[start:end].decode("utf-8", "replace")
            if name.startswith("/usr/lib/swift/"):
                swift_ords.add(dylib_ord)
        if cmd == 0x80000034:
            fixup_cmd = (struct.unpack_from("<II", b, off + 8))
        off += cs
    if not fixup_cmd or not swift_ords:
        return
    dataoff, datasize = fixup_cmd
    bfix = b[dataoff:dataoff + datasize]
    if len(bfix) < 28:
        return
    ver, starts, imports, symbols, count, fmt, symfmt = struct.unpack_from("<7I", bfix, 0)
    for i in range(count):
        p = imports + 8 * i
        v = struct.unpack_from("<Q", bfix, p)[0]
        if (v & 0xff) in swift_ords:
            struct.pack_into("<Q", bfix, p, v | (1 << 8))
    b[dataoff:dataoff + datasize] = bfix
    print("weak swift import libs", len(swift_ords))


def prune_classlist(b, patch_file_path):
    j = json.loads(patch_file_path.read_text(encoding="utf-8"))
    off = int(j["classlist_off"], 16)
    low = int(j["dummy_low36"])
    for idx in j["patch_indices"]:
        p = off + 8 * idx
        v = struct.unpack_from("<Q", b, p)[0]
        v = (v & ~((1 << 36) - 1)) | (low & ((1 << 36) - 1))
        struct.pack_into("<Q", b, p, v)
    print("pruned classlist entries", len(j["patch_indices"]))


def patch_file(path: Path):
    try:
        b = bytearray(path.read_bytes())
    except Exception:
        return
    if len(b) < 32 or struct.unpack_from("<I", b, 0)[0] != MAGIC:
        return
    ncmds, sizeofcmds = struct.unpack_from("<II", b, 16)
    off = 32
    saw_build = False
    changed = False
    version_min_off = None
    for _ in range(ncmds):
        cmd, cs = struct.unpack_from("<II", b, off)
        if cmd == LC_BUILD_VERSION:
            struct.pack_into("<I", b, off + 8, 7)
            saw_build = True
        elif cmd == LC_VERSION_MIN_IPHONEOS:
            version_min_off = off
        if cmd == LC_LOAD_DYLIB:
            nameoff = struct.unpack_from("<I", b, off + 8)[0]
            name = b[off + nameoff:b.find(b"\0", off + nameoff)].decode("utf-8", "replace")
            if name.startswith("/usr/lib/swift/"):
                struct.pack_into("<I", b, off, LC_LOAD_WEAK_DYLIB)
                changed = True
                print("weak", name, path)
        off += cs
    changed = changed or saw_build or version_min_off is not None
    if version_min_off is not None:
        # turn the old 16-byte version-min command into a no-op source-version command
        struct.pack_into("<IIQ", b, version_min_off, LC_SOURCE_VERSION, 16, 0)
        end = 32 + sizeofcmds
        first = first_data_offset(b, ncmds, sizeofcmds)
        if end + 24 > first:
            print("no room", path, end, first)
            return
        struct.pack_into("<IIIIII", b, end, LC_BUILD_VERSION, 24, 7, 0x0f0000, 0x120000, 0)
        ncmds += 1
        sizeofcmds += 24
        struct.pack_into("<II", b, 16, ncmds, sizeofcmds)
    weak_swift_imports(b)
    changed = True
    hits = disable_sections(b, ["__init_offsets", "__mod_init_func"])
    if hits:
        changed = True
        print("disabled", hits, path)
    if path.name == "GraceLogin.dylib":
        prune_classlist(b, Path(__file__).with_name("classlist_patch.json"))
        changed = True
    if changed:
        path.write_bytes(b)
        print("patched", path, "build" if saw_build else "version-min")


def main():
    root = Path(sys.argv[1])
    for p in root.rglob("*"):
        if p.is_file():
            patch_file(p)


if __name__ == "__main__":
    main()
