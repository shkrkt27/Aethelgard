"""Bundle the two packs without test files or development tooling."""

import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
PACKS = (ROOT / "Aethelgard BP", ROOT / "Aethelgard RP")


def package():
    manifests = [json.loads((pack / "manifest.json").read_text()) for pack in PACKS]
    version = manifests[0]["header"]["version"]
    assert all(manifest["header"]["version"] == version for manifest in manifests)
    resource_dependency = next(
        dep for dep in manifests[0]["dependencies"]
        if dep.get("uuid") == manifests[1]["header"]["uuid"]
    )
    assert resource_dependency["version"] == version
    output = ROOT / f"Aethelgard_Sorcery_v{'.'.join(map(str, version))}.mcaddon"
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for pack in PACKS:
            for path in sorted(pack.rglob("*")):
                if path.is_file():
                    archive.write(path, path.relative_to(ROOT))
    with ZipFile(output) as archive:
        assert archive.testzip() is None
        for pack in PACKS:
            for path in pack.rglob("*"):
                if path.is_file():
                    assert archive.read(str(path.relative_to(ROOT))) == path.read_bytes()
    print(f"Created and verified: {output.name}")


if __name__ == "__main__":
    package()
