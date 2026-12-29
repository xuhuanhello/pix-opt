"""Copy only selected cells. A transparent candidate cannot punch a hole in a locked silhouette."""
import json
import sys
from PIL import Image, ImageChops

job = json.load(sys.stdin)
base, candidate = (Image.open(path).convert("RGBA") for path in job["inputs"])
mask = Image.open(job["mask"]).convert("RGBA").getchannel("A").point(lambda a: 255 if a >= 128 else 0)
if job["params"]["lock"]:
    alpha = base.getchannel("A")
    visible = alpha.point(lambda a: 255 if a else 0)
    # Keep the four-connected boundary, including holes and the sides of the canvas.
    interior = Image.new("L", base.size)
    interior.paste(visible)
    for dx, dy in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
        shifted = Image.new("L", base.size)
        shifted.paste(visible, (dx, dy))
        interior = ImageChops.darker(interior, shifted)
    mask = ImageChops.darker(mask, interior)
    mask = ImageChops.darker(mask, candidate.getchannel("A").point(lambda a: 255 if a else 0))
    candidate.putalpha(alpha)
base.paste(candidate, mask=mask)
base.save(job["output"])
