"""Update both Minecraft pack versions and build a local .mcaddon."""
import argparse
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
PACKS = [ROOT / name for name in ("Aethelgard BP", "Aethelgard RP")]


def build(version):
    parts = list(map(int, version.split(".")))
    manifests = [pack / "manifest.json" for pack in PACKS]
    bp, rp = [json.loads(path.read_text(encoding="utf8")) for path in manifests]
    link, = [dep for dep in bp["dependencies"] if dep.get("uuid") == rp["header"]["uuid"]]
    link["version"] = parts
    updates = {}
    for path, data in zip(manifests, (bp, rp)):
        data["header"]["name"] = f"Aethelgard Sorcery v{version}"
        for entry in [data["header"], *data["modules"]]:
            entry["version"] = parts
        updates[path] = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode()

    output = ROOT / f"Aethelgard_Sorcery_v{version}.mcaddon"
    with TemporaryDirectory(dir=ROOT) as temp:
        archive = Path(temp) / output.name
        with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=9) as addon:
            for pack in PACKS:
                for path in sorted(pack.rglob("*")):
                    if not path.is_file():
                        continue
                    name = path.relative_to(ROOT).as_posix()
                    if path in updates:
                        addon.writestr(name, updates[path])
                    else:
                        addon.write(path, name)
        with ZipFile(archive) as addon:
            if addon.testzip() is not None:
                raise ValueError("Corrupt archive")
        for path, content in updates.items():
            path.write_bytes(content)
        archive.replace(output)
    print(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version", help="e.g. 1.21.28")
    args = parser.parse_args()
    if not re.fullmatch(r"(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2}", args.version):
        parser.error("Expected a version like 1.21.28")
    build(args.version)
