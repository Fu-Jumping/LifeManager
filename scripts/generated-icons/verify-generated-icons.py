from __future__ import annotations

from pathlib import Path
from typing import Iterable

from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
ICON_DIR = ROOT / "src" / "assets" / "generated-icons" / "emoji-replacements"
MANIFEST_PATH = ROOT / "src" / "assets" / "generated-icons" / "generatedIconManifest.ts"


def read_manifest_names() -> list[str]:
    source = MANIFEST_PATH.read_text(encoding="utf-8")
    start = source.index("export const generatedIconNames = [")
    end = source.index("] as const;", start)
    names: list[str] = []
    for line in source[start:end].splitlines():
        stripped = line.strip().rstrip(",")
        if stripped.startswith("'") and stripped.endswith("'"):
            names.append(stripped.strip("'"))
    return names


def expected_paths() -> Iterable[Path]:
    for name in read_manifest_names():
        yield ICON_DIR / f"{name}.webp"


def validate_icon(path: Path) -> dict[str, object]:
    if not path.exists():
        raise AssertionError(f"missing icon: {path}")
    if path.stat().st_size <= 0:
        raise AssertionError(f"empty icon: {path}")

    with Image.open(path) as source:
        source_format = source.format or ""
        source_bands = source.getbands()
        image = source.convert("RGBA")

    if source_format != "WEBP":
        raise AssertionError(f"{path.name} format is {source_format}, expected WEBP")
    if "A" not in source_bands:
        raise AssertionError(f"{path.name} does not contain a real alpha channel")

    width, height = image.size
    if width < 96 or height < 96:
        raise AssertionError(f"{path.name} is too small: {width}x{height}")

    alpha = image.getchannel("A")
    bbox = alpha.getbbox()
    if bbox is None:
        raise AssertionError(f"{path.name} has no non-transparent pixels")

    corners = [
        image.getpixel((0, 0))[3],
        image.getpixel((width - 1, 0))[3],
        image.getpixel((0, height - 1))[3],
        image.getpixel((width - 1, height - 1))[3],
    ]
    if any(value != 0 for value in corners):
        raise AssertionError(f"{path.name} has non-transparent corners: {corners}")

    left, top, right, bottom = bbox
    margins = [left, top, width - right, height - bottom]
    edge_warning = min(margins) < 4

    opaque_pixels = sum(1 for value in alpha.getdata() if value > 16)
    coverage = opaque_pixels / (width * height)
    if coverage < 0.025 or coverage > 0.62:
        raise AssertionError(f"{path.name} has suspicious coverage: {coverage:.3f}")

    thumb = image.resize((48, 48), Image.Resampling.LANCZOS)
    if thumb.getchannel("A").getbbox() is None:
        raise AssertionError(f"{path.name} is not readable at 48px")

    return {
        "name": path.name,
        "size": f"{width}x{height}",
        "bytes": path.stat().st_size,
        "coverage": round(coverage, 4),
        "bbox": bbox,
        "margins": margins,
        "edgeWarning": edge_warning,
    }


def main() -> None:
    paths = list(expected_paths())
    runtime_paths = sorted(ICON_DIR.glob("*.webp"))
    expected_names = {path.name for path in paths}
    runtime_names = {path.name for path in runtime_paths}
    extra = sorted(runtime_names - expected_names)
    if extra:
        raise AssertionError(f"untracked generated icon files: {extra}")

    results = [validate_icon(path) for path in paths]
    for result in results:
        print(
            f"ICON\t{result['name']}\t{result['size']}\t{result['bytes']} bytes\t"
            f"coverage={result['coverage']}\tbbox={result['bbox']}\t"
            f"margins={result['margins']}\tedgeWarning={result['edgeWarning']}",
        )

    warning_count = sum(1 for result in results if result["edgeWarning"])
    print(f"ICON_COUNT={len(results)}")
    print(f"EDGE_WARNING_COUNT={warning_count}")
    print("GENERATED_ICON_VALIDATION_OK")


if __name__ == "__main__":
    main()
