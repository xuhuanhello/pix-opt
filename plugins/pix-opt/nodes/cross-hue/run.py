"""Report small connected color families surrounded by a different family."""
import colorsys
import json
import sys
from collections import Counter
from PIL import Image

job = json.load(sys.stdin)
image = Image.open(job["inputs"][0]).convert("RGBA")
width, height = image.size
limit = job["params"]["limit"]
mech = job["params"]["mode"] == "灰色与暖色"


def family(pixel):
    r, g, b, a = pixel
    peak = max(r, g, b)
    if a <= 128 or peak < 32:
        return 0
    if (peak - min(r, g, b)) / peak < 0.22:
        return 1
    if mech:
        return 2
    hue = colorsys.rgb_to_hsv(r, g, b)[0]
    return 2 + int(hue * 6 + 0.5) % 6


def neighbours(i):
    x = i % width
    if x:
        yield i - 1
    if x + 1 < width:
        yield i + 1
    if i >= width:
        yield i - width
    if i + width < width * height:
        yield i + width
    if not mech:
        for step in (-width, width):
            if 0 <= i + step < width * height:
                if x:
                    yield i + step - 1
                if x + 1 < width:
                    yield i + step + 1


pixels = image.load()
groups = bytearray(family(pixels[x, y]) for y in range(height) for x in range(width))
seen = bytearray(len(groups))
spots = []
for start, group in enumerate(groups):
    if not group or seen[start]:
        continue
    seen[start] = 1
    region, border = [start], set()
    for i in region:
        for j in neighbours(i):
            if groups[j] != group:
                if groups[j] and len(region) <= limit:
                    border.add(j)
            elif not seen[j]:
                region.append(j)
                seen[j] = 1
    if len(region) > limit or len(border) < 2:
        continue
    count = Counter(groups[j] for j in border).most_common(1)[0][1]
    if count < 2 or count * 2 <= len(border):
        continue
    x, y = start % width, start // width
    color = "#%02X%02X%02X" % pixels[x, y][:3]
    spots.append(dict(x=x, y=y, size=len(region), color=color, label="异色小块"))

print(json.dumps({"spots": sorted(spots, key=lambda p: p["size"])[:20000]}))
