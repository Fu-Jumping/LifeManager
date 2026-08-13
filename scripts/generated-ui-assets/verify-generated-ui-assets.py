from __future__ import annotations

from pathlib import Path
from typing import Iterable

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageStat


ROOT = Path(__file__).resolve().parents[2]
ASSET_ROOT = ROOT / "src" / "assets" / "generated-ui-assets"
PROP_DIR = ASSET_ROOT / "props"
TEXTURE_DIR = ASSET_ROOT / "textures"
CONTACT_SHEET_DIR = (
    ROOT
    / "artifacts"
    / "generated-ui-assets"
    / "2026-08-11"
    / "contact-sheets"
)

EXPECTED_PROP_ASSETS = [
    "prop-task-empty-seedling-tray.png",
    "prop-task-progress-empty-board.png",
    "prop-task-calendar-empty-tag.png",
    "prop-health-sleep-empty-bed.png",
    "prop-health-water-empty-bottle.png",
]

EXPECTED_TEXTURE_ASSETS = [
    "texture-health-glass-condensation-soft.png",
    "texture-health-paper-fiber-warm.png",
]

TEXTURE_LIMITS = {
    "texture-health-glass-condensation-soft.png": {
        "alpha_mean_min": 34,
        "alpha_mean_max": 56,
        "alpha_max_max": 128,
        "coverage_16_min": 0.72,
        "coverage_40_min": 0.18,
        "panel_detail_mean_min": 3.6,
        "panel_detail_std_min": 3.6,
    },
    "texture-health-paper-fiber-warm.png": {
        "alpha_mean_min": 28,
        "alpha_mean_max": 52,
        "alpha_max_max": 112,
        "coverage_16_min": 0.7,
        "coverage_40_min": 0.12,
        "panel_detail_mean_min": 3.0,
        "panel_detail_std_min": 3.0,
    },
}


def iter_expected_prop_paths() -> Iterable[Path]:
    for file_name in EXPECTED_PROP_ASSETS:
        yield PROP_DIR / file_name


def iter_expected_texture_paths() -> Iterable[Path]:
    for file_name in EXPECTED_TEXTURE_ASSETS:
        yield TEXTURE_DIR / file_name


def alpha_bbox(image: Image.Image) -> tuple[int, int, int, int]:
    alpha = image.getchannel("A")
    bbox = alpha.getbbox()
    if bbox is None:
        raise AssertionError("image has no non-transparent pixels")
    return bbox


def open_rgba_png(path: Path) -> tuple[Image.Image, str]:
    if not path.exists():
        raise AssertionError(f"missing asset: {path}")
    if path.stat().st_size <= 0:
        raise AssertionError(f"empty asset: {path}")

    with Image.open(path) as source:
        source_format = source.format or ""
        source_bands = source.getbands()
        image = source.convert("RGBA")

    if source_format != "PNG":
        raise AssertionError(f"{path.name} format is {source_format}, expected PNG")
    if "A" not in source_bands:
        raise AssertionError(f"{path.name} does not contain a real alpha channel")
    return image, source_format


def validate_prop_asset(path: Path) -> dict[str, object]:
    image, _ = open_rgba_png(path)
    width, height = image.size
    if width < 512 or height < 512:
        raise AssertionError(f"{path.name} is too small: {width}x{height}")

    corners = [
        image.getpixel((0, 0))[3],
        image.getpixel((width - 1, 0))[3],
        image.getpixel((0, height - 1))[3],
        image.getpixel((width - 1, height - 1))[3],
    ]
    if any(alpha != 0 for alpha in corners):
        raise AssertionError(f"{path.name} has non-transparent corners: {corners}")

    bbox = alpha_bbox(image)
    left, top, right, bottom = bbox
    margins = [left, top, width - right, height - bottom]
    if min(margins) < 48:
        raise AssertionError(f"{path.name} subject is too close to edge: margins={margins}")

    alpha = image.getchannel("A")
    non_empty = sum(1 for value in alpha.getdata() if value > 16)
    total = width * height
    coverage = non_empty / total
    if coverage < 0.04 or coverage > 0.45:
        raise AssertionError(f"{path.name} has suspicious coverage: {coverage:.3f}")

    green_leak = 0
    opaque_pixels = 0
    for red, green, blue, alpha_value in image.getdata():
        if alpha_value <= 32:
            continue
        opaque_pixels += 1
        if green > 210 and red < 40 and blue < 40:
            green_leak += 1
    green_leak_ratio = green_leak / max(opaque_pixels, 1)
    if green_leak_ratio > 0.012:
        raise AssertionError(f"{path.name} still has green-key spill: {green_leak_ratio:.4f}")

    thumb = image.resize((96, 96), Image.Resampling.LANCZOS)
    thumb_alpha = thumb.getchannel("A")
    if thumb_alpha.getbbox() is None:
        raise AssertionError(f"{path.name} is not readable at 96px")

    return {
        "kind": "PROP",
        "name": path.name,
        "size": f"{width}x{height}",
        "bytes": path.stat().st_size,
        "bbox": bbox,
        "coverage": round(coverage, 4),
        "greenLeakRatio": round(green_leak_ratio, 5),
    }


def edge_delta(alpha: Image.Image, direction: str) -> float:
    width, height = alpha.size
    if direction == "lr":
        pairs = (
            abs(alpha.getpixel((0, y)) - alpha.getpixel((width - 1, y)))
            for y in range(height)
        )
        return sum(pairs) / height

    pairs = (
        abs(alpha.getpixel((x, 0)) - alpha.getpixel((x, height - 1)))
        for x in range(width)
    )
    return sum(pairs) / width


def validate_texture_asset(path: Path) -> dict[str, object]:
    image, _ = open_rgba_png(path)
    width, height = image.size
    if width != height:
        raise AssertionError(f"{path.name} must be square, got {width}x{height}")
    if width < 2048:
        raise AssertionError(f"{path.name} is too small: {width}x{height}")

    limits = TEXTURE_LIMITS[path.name]
    alpha = image.getchannel("A")
    alpha_stat = ImageStat.Stat(alpha)
    alpha_min, alpha_max = alpha.getextrema()
    if alpha_max > limits["alpha_max_max"]:
        raise AssertionError(f"{path.name} alpha is too strong: max={alpha_max}")
    if alpha_stat.mean[0] < limits["alpha_mean_min"]:
        raise AssertionError(f"{path.name} alpha is too faint: mean={alpha_stat.mean[0]:.2f}")
    if alpha_stat.mean[0] > limits["alpha_mean_max"]:
        raise AssertionError(f"{path.name} alpha is too heavy: mean={alpha_stat.mean[0]:.2f}")
    if alpha_min < 0:
        raise AssertionError(f"{path.name} has invalid alpha minimum: {alpha_min}")

    corners = [
        alpha.getpixel((0, 0)),
        alpha.getpixel((width - 1, 0)),
        alpha.getpixel((0, height - 1)),
        alpha.getpixel((width - 1, height - 1)),
    ]
    if max(corners) > 40:
        raise AssertionError(f"{path.name} has heavy texture corners: {corners}")

    alpha_values = list(alpha.getdata())
    coverage_16 = sum(1 for value in alpha_values if value > 16) / (width * height)
    coverage_40 = sum(1 for value in alpha_values if value > 40) / (width * height)
    if coverage_16 < limits["coverage_16_min"] or coverage_16 > 0.98:
        raise AssertionError(f"{path.name} has suspicious texture coverage>16: {coverage_16:.3f}")
    if coverage_40 < limits["coverage_40_min"]:
        raise AssertionError(f"{path.name} lacks strong visible texture details: coverage>40={coverage_40:.3f}")

    panel = Image.new("RGBA", image.size, (253, 252, 247, 255))
    panel.alpha_composite(image)
    panel_luma = panel.convert("L")
    panel_detail = ImageChops.difference(
        panel_luma,
        panel_luma.filter(ImageFilter.GaussianBlur(18)),
    )
    panel_detail_stat = ImageStat.Stat(panel_detail)
    if panel_detail_stat.mean[0] < limits["panel_detail_mean_min"]:
        raise AssertionError(
            f"{path.name} is too blank on a light panel: detailMean={panel_detail_stat.mean[0]:.2f}",
        )
    if panel_detail_stat.stddev[0] < limits["panel_detail_std_min"]:
        raise AssertionError(
            f"{path.name} lacks visible panel variation: detailStd={panel_detail_stat.stddev[0]:.2f}",
        )

    edge_lr = edge_delta(alpha, "lr")
    edge_tb = edge_delta(alpha, "tb")
    if edge_lr > 3 or edge_tb > 3:
        raise AssertionError(
            f"{path.name} has visible tile edge delta: lr={edge_lr:.2f}, tb={edge_tb:.2f}",
        )

    return {
        "kind": "TEXTURE",
        "name": path.name,
        "size": f"{width}x{height}",
        "bytes": path.stat().st_size,
        "coverage16": round(coverage_16, 4),
        "coverage40": round(coverage_40, 4),
        "alphaMean": round(alpha_stat.mean[0], 2),
        "alphaStd": round(alpha_stat.stddev[0], 2),
        "alphaMax": alpha_max,
        "panelDetailMean": round(panel_detail_stat.mean[0], 2),
        "panelDetailStd": round(panel_detail_stat.stddev[0], 2),
        "edgeLR": round(edge_lr, 2),
        "edgeTB": round(edge_tb, 2),
    }


def checker_tile(size: int) -> Image.Image:
    tile = Image.new("RGBA", (size, size), (255, 255, 245, 255))
    draw = ImageDraw.Draw(tile)
    step = 12
    for y in range(0, size, step):
        for x in range(0, size, step):
            if (x // step + y // step) % 2 == 0:
                draw.rectangle((x, y, x + step - 1, y + step - 1), fill=(226, 238, 207, 255))
    return tile


def make_prop_contact_sheet(paths: list[Path], file_name: str) -> None:
    CONTACT_SHEET_DIR.mkdir(parents=True, exist_ok=True)
    tile_size = 180
    label_height = 34
    padding = 16
    width = padding * 2 + len(paths) * tile_size
    height = padding * 2 + tile_size + label_height
    sheet = Image.new("RGBA", (width, height), (247, 251, 238, 255))
    draw = ImageDraw.Draw(sheet)

    for index, path in enumerate(paths):
        with Image.open(path) as source:
            image = source.convert("RGBA")
        tile = checker_tile(tile_size)
        image.thumbnail((tile_size - 28, tile_size - 28), Image.Resampling.LANCZOS)
        tile.alpha_composite(image, ((tile_size - image.width) // 2, (tile_size - image.height) // 2))
        x0 = padding + index * tile_size
        y0 = padding
        sheet.alpha_composite(tile, (x0, y0))
        label = path.stem.replace("prop-", "")
        draw.text((x0 + 8, y0 + tile_size + 8), label, fill=(32, 98, 54, 255))

    sheet.save(CONTACT_SHEET_DIR / file_name)


def make_texture_contact_sheet(paths: list[Path]) -> None:
    CONTACT_SHEET_DIR.mkdir(parents=True, exist_ok=True)
    tile_width = 420
    tile_height = 280
    label_height = 32
    padding = 18
    columns = 3
    width = padding * 2 + columns * tile_width
    height = padding * 2 + len(paths) * (tile_height + label_height)
    sheet = Image.new("RGBA", (width, height), (247, 251, 238, 255))
    draw = ImageDraw.Draw(sheet)

    for row, path in enumerate(paths):
        with Image.open(path) as source:
            image = source.convert("RGBA")
        x0 = padding
        y0 = padding + row * (tile_height + label_height)
        panel_crop = image.crop((180, 240, 1140, 880)).resize(
            (tile_width, tile_height),
            Image.Resampling.LANCZOS,
        )
        panel = Image.new("RGBA", (tile_width, tile_height), (253, 252, 247, 255))
        panel.alpha_composite(panel_crop)
        sheet.alpha_composite(panel, (x0, y0))

        cover = image.resize((1180, 1180), Image.Resampling.LANCZOS).crop(
            (220, 280, 220 + tile_width, 280 + tile_height),
        )
        cover_panel = Image.new("RGBA", (tile_width, tile_height), (251, 250, 240, 255))
        cover_panel.alpha_composite(cover)
        sheet.alpha_composite(cover_panel, (x0 + tile_width, y0))

        alpha = image.getchannel("A")
        enhanced_alpha = Image.eval(alpha, lambda value: max(0, min(255, (value - 8) * 4)))
        enhanced = Image.merge("RGBA", (enhanced_alpha, enhanced_alpha, enhanced_alpha, Image.new("L", image.size, 255)))
        enhanced = enhanced.resize((tile_width, tile_height), Image.Resampling.LANCZOS)
        sheet.alpha_composite(enhanced, (x0 + tile_width * 2, y0))

        label = path.stem.replace("texture-health-", "")
        draw.text((x0 + 8, y0 + tile_height + 8), f"{label} panel", fill=(32, 98, 54, 255))
        draw.text(
            (x0 + tile_width + 8, y0 + tile_height + 8),
            f"{label} large cover",
            fill=(32, 98, 54, 255),
        )
        draw.text(
            (x0 + tile_width * 2 + 8, y0 + tile_height + 8),
            f"{label} alpha x4",
            fill=(32, 98, 54, 255),
        )

    sheet.save(CONTACT_SHEET_DIR / "health-textures.png")


def main() -> None:
    prop_paths = list(iter_expected_prop_paths())
    texture_paths = list(iter_expected_texture_paths())
    results = [
        *(validate_prop_asset(path) for path in prop_paths),
        *(validate_texture_asset(path) for path in texture_paths),
    ]
    make_prop_contact_sheet(prop_paths[:3], "task-empty-states.png")
    make_prop_contact_sheet(prop_paths[3:], "health-props.png")
    make_texture_contact_sheet(texture_paths)

    for result in results:
        if result["kind"] == "PROP":
            print(
                f"PROP\t{result['name']}\t{result['size']}\t{result['bytes']} bytes\t"
                f"coverage={result['coverage']}\tgreenLeak={result['greenLeakRatio']}",
            )
            continue
        print(
            f"TEXTURE\t{result['name']}\t{result['size']}\t{result['bytes']} bytes\t"
            f"coverage16={result['coverage16']}\tcoverage40={result['coverage40']}\t"
            f"alphaMean={result['alphaMean']}\talphaStd={result['alphaStd']}\t"
            f"alphaMax={result['alphaMax']}\tpanelDetailMean={result['panelDetailMean']}\t"
            f"panelDetailStd={result['panelDetailStd']}\tedgeLR={result['edgeLR']}\t"
            f"edgeTB={result['edgeTB']}",
        )

    print(f"CONTACT_SHEET_DIR={CONTACT_SHEET_DIR}")
    print("VALIDATION_OK")


if __name__ == "__main__":
    main()
