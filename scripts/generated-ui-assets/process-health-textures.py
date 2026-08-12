from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageStat


ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIR = ROOT / "artifacts" / "generated-ui-assets" / "2026-08-11" / "source"
PROCESSED_DIR = ROOT / "artifacts" / "generated-ui-assets" / "2026-08-11" / "processed"
RUNTIME_DIR = ROOT / "src" / "assets" / "generated-ui-assets" / "textures"
CONTACT_SHEET_DIR = ROOT / "artifacts" / "generated-ui-assets" / "2026-08-11" / "contact-sheets"


TEXTURE_CONFIGS = {
    "texture-health-glass-condensation-soft": {
        "source": SOURCE_DIR / "texture-health-glass-condensation-soft-source-v2.png",
        "base_alpha": 8,
        "detail_alpha": 100,
        "alpha_clip": 126,
        "rgb_scale": np.array([0.78, 0.80, 0.78]),
        "rgb_bias": np.array([18, 28, 24]),
        "feature_mix": (0.64, 0.46, 0.20),
        "edge_fade": 118,
    },
    "texture-health-paper-fiber-warm": {
        "source": SOURCE_DIR / "texture-health-paper-fiber-warm-source-v2.png",
        "base_alpha": 8,
        "detail_alpha": 88,
        "alpha_clip": 108,
        "rgb_scale": np.array([0.82, 0.80, 0.74]),
        "rgb_bias": np.array([20, 22, 18]),
        "feature_mix": (0.62, 0.50, 0.22),
        "edge_fade": 118,
    },
}


def normalize(values: np.ndarray, percentile: float) -> np.ndarray:
    high = np.percentile(values, percentile)
    if high <= 0:
        return np.zeros_like(values)
    return np.clip(values / high, 0, 1)


def process_texture(name: str, config: dict[str, object]) -> Image.Image:
    source_path = config["source"]
    if not isinstance(source_path, Path) or not source_path.exists():
        raise FileNotFoundError(f"missing texture source for {name}: {source_path}")

    image = Image.open(source_path).convert("RGB").resize((2048, 2048), Image.Resampling.LANCZOS)
    rgb = np.asarray(image).astype(np.float32)
    luminance = image.convert("L")
    luminance_values = np.asarray(luminance).astype(np.float32)
    blur_small = np.asarray(luminance.filter(ImageFilter.GaussianBlur(4))).astype(np.float32)
    blur_large = np.asarray(luminance.filter(ImageFilter.GaussianBlur(42))).astype(np.float32)
    high_frequency = np.abs(luminance_values - blur_small)
    broad_variation = np.abs(blur_small - blur_large)
    edge_detail = np.asarray(
        luminance.filter(ImageFilter.FIND_EDGES).filter(ImageFilter.GaussianBlur(0.8)),
    ).astype(np.float32)

    detail_weight, broad_weight, edge_weight = config["feature_mix"]
    feature = np.clip(
        detail_weight * normalize(high_frequency, 98.6)
        + broad_weight * normalize(broad_variation, 98.6)
        + edge_weight * normalize(edge_detail, 99.0),
        0,
        1,
    )
    feature_image = Image.fromarray(np.uint8(feature * 255), "L").filter(ImageFilter.GaussianBlur(0.35))
    feature = np.asarray(feature_image).astype(np.float32) / 255

    alpha = config["base_alpha"] + (feature**0.78) * config["detail_alpha"]
    height, width = alpha.shape
    y_distance = np.minimum(np.arange(height), np.arange(height)[::-1])[:, None]
    x_distance = np.minimum(np.arange(width), np.arange(width)[::-1])[None, :]
    edge_fade = np.clip(np.minimum(x_distance, y_distance) / config["edge_fade"], 0, 1)
    alpha = config["base_alpha"] + (alpha - config["base_alpha"]) * edge_fade

    output_rgb = rgb * config["rgb_scale"] + config["rgb_bias"]
    output_rgb = output_rgb * (1 - 0.20 * feature[..., None])
    output = Image.fromarray(
        np.dstack(
            [
                np.clip(output_rgb, 0, 255).astype(np.uint8),
                np.clip(alpha, 0, config["alpha_clip"]).astype(np.uint8),
            ],
        ),
        "RGBA",
    )
    return output


def save_outputs(name: str, image: Image.Image) -> tuple[Path, Path]:
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    processed_path = PROCESSED_DIR / f"{name}.png"
    runtime_path = RUNTIME_DIR / f"{name}.png"
    image.save(processed_path)
    image.save(runtime_path)
    return processed_path, runtime_path


def make_contact_sheet(outputs: list[tuple[str, Image.Image]]) -> Path:
    CONTACT_SHEET_DIR.mkdir(parents=True, exist_ok=True)
    tile_width = 420
    tile_height = 280
    label_height = 32
    padding = 18
    sheet = Image.new(
        "RGBA",
        (padding * 2 + tile_width * 3, padding * 2 + len(outputs) * (tile_height + label_height)),
        (247, 251, 238, 255),
    )
    draw = ImageDraw.Draw(sheet)

    for row, (name, image) in enumerate(outputs):
        y0 = padding + row * (tile_height + label_height)
        panel_crop = image.crop((180, 240, 1140, 880)).resize(
            (tile_width, tile_height),
            Image.Resampling.LANCZOS,
        )
        panel = Image.new("RGBA", (tile_width, tile_height), (253, 252, 247, 255))
        panel.alpha_composite(panel_crop)
        sheet.alpha_composite(panel, (padding, y0))

        large_cover = image.resize((1180, 1180), Image.Resampling.LANCZOS).crop(
            (220, 280, 220 + tile_width, 280 + tile_height),
        )
        cover_panel = Image.new("RGBA", (tile_width, tile_height), (251, 250, 240, 255))
        cover_panel.alpha_composite(large_cover)
        sheet.alpha_composite(cover_panel, (padding + tile_width, y0))

        alpha = image.getchannel("A")
        enhanced_alpha = Image.eval(alpha, lambda value: max(0, min(255, (value - 8) * 4)))
        enhanced = Image.merge(
            "RGBA",
            (enhanced_alpha, enhanced_alpha, enhanced_alpha, Image.new("L", image.size, 255)),
        ).resize((tile_width, tile_height), Image.Resampling.LANCZOS)
        sheet.alpha_composite(enhanced, (padding + tile_width * 2, y0))

        label = name.replace("texture-health-", "")
        draw.text((padding + 8, y0 + tile_height + 8), f"{label} panel", fill=(32, 98, 54, 255))
        draw.text(
            (padding + tile_width + 8, y0 + tile_height + 8),
            f"{label} large cover",
            fill=(32, 98, 54, 255),
        )
        draw.text(
            (padding + tile_width * 2 + 8, y0 + tile_height + 8),
            f"{label} alpha x4",
            fill=(32, 98, 54, 255),
        )

    contact_sheet_path = CONTACT_SHEET_DIR / "health-textures-processing-preview.png"
    sheet.save(contact_sheet_path)
    return contact_sheet_path


def panel_detail(image: Image.Image) -> tuple[float, float]:
    panel = Image.new("RGBA", image.size, (253, 252, 247, 255))
    panel.alpha_composite(image)
    panel_luma = panel.convert("L")
    detail = ImageChops.difference(panel_luma, panel_luma.filter(ImageFilter.GaussianBlur(18)))
    detail_stat = ImageStat.Stat(detail)
    return detail_stat.mean[0], detail_stat.stddev[0]


def main() -> None:
    outputs: list[tuple[str, Image.Image]] = []
    for name, config in TEXTURE_CONFIGS.items():
        image = process_texture(name, config)
        processed_path, runtime_path = save_outputs(name, image)
        alpha = image.getchannel("A")
        alpha_values = np.asarray(alpha)
        alpha_stat = ImageStat.Stat(alpha)
        detail_mean, detail_std = panel_detail(image)
        outputs.append((name, image))
        print(
            f"{name}\tprocessed={processed_path}\truntime={runtime_path}\t"
            f"alphaMean={alpha_stat.mean[0]:.2f}\talphaMax={alpha.getextrema()[1]}\t"
            f"coverage16={(alpha_values > 16).mean():.4f}\tcoverage40={(alpha_values > 40).mean():.4f}\t"
            f"panelDetailMean={detail_mean:.2f}\tpanelDetailStd={detail_std:.2f}",
        )

    contact_sheet_path = make_contact_sheet(outputs)
    print(f"CONTACT_SHEET={contact_sheet_path}")
    print("PROCESSING_OK")


if __name__ == "__main__":
    main()
