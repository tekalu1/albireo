"""Compare the hidden Electron window with approved 464 x 680 reference images."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[2]
out = root / "temporary/closed-only"
out.mkdir(parents=True, exist_ok=True)
states = "on hover keyboard typing operating long stopped borrow handoff login rec update off".split()
sheet = Image.new("RGB", (928, 160 * 7), "white")
for i, name in enumerate(states):
    ref = "hover" if name == "keyboard" else name
    pair = Image.new("RGB", (928, 320), "white")
    for x, path in [(0, Path(sys.argv[1]) / f"win-{ref}.png"), (464, root / f"docs/shots/A/{name}.png")]:
        with Image.open(path) as img:
            image = img.convert("RGBA").resize((464, 680), Image.Resampling.LANCZOS)
            pair.paste(image, (x, -360), image)
    draw = ImageDraw.Draw(pair)
    for x, label in [(0, "Mock"), (464, "Albireo")]:
        draw.text((x + 8, 6), f"{name} / {label}", fill="black")
    pair.save(out / f"{name}.png")
    sheet.paste(pair.resize((464, 160)), (i % 2 * 464, i // 2 * 160))
sheet.save(out / "index.png")
