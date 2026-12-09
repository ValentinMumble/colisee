"""Draws Colisée's icon, the Colosseum, as an SVG: python3 scripts/icon.py <out.svg> [--square].

The front of the oval wall bends towards you, with three tiers of arches and the attic on top. On the right the outer
wall is broken down by two tiers, as on the real one, and the inside shows over the wall.
"""

import math
import sys

# The app's parcel-label colours: a white Colosseum on black, its arches lit in signal yellow (navy "night and gold"
# until 2026-12-09).
PALETTE = {
    'sky_top': '#2b2b2b',
    'sky_bottom': '#0a0a0a',
    'stone': '#f7f7f5',
    'stone_shade': '#c4c4c4',
    'inside': '#7d7d7d',
    'openings': '#ffd60a',
}

CENTER_X = 32
RADIUS_X = 23
BEND = 5  # How far the middle of the wall comes down below its ends: the oval seen from a little above.

WALL_TOP = 15
ATTIC_BOTTOM = 20
TIERS = [(21, 29), (30, 38), (39, 47)]  # Top and bottom of each tier of arches, at the wall's ends.
WALL_BOTTOM = 49
BROKEN_FROM_X = 38  # Right of this, the attic and the top tier are gone.
BROKEN_TOP = TIERS[1][0] - 1
ARCH_ANGLES = [-72 + 18 * index for index in range(9)]


def bend(x: float) -> float:
    """How far down the wall's front is at x."""
    across = max(-1.0, min(1.0, (x - CENTER_X) / RADIUS_X))
    return BEND * math.sqrt(1 - across * across)


def curve(level: float, start: float, end: float, steps: int = 24) -> list[tuple[float, float]]:
    """Points along the wall's front at a given height, from x=start to x=end."""
    return [
        (start + (end - start) * step / steps, level + bend(start + (end - start) * step / steps))
        for step in range(steps + 1)
    ]


def path(points: list[tuple[float, float]]) -> str:
    head, *rest = points
    return f'M{head[0]:.2f} {head[1]:.2f}' + ''.join(f'L{x:.2f} {y:.2f}' for x, y in rest) + 'Z'


def arch(x: float, top: float, width: float, height: float) -> str:
    half = width / 2
    return (
        f'M{x - half:.2f} {top + height:.2f}V{top + half:.2f}'
        f'A{half:.2f} {half:.2f} 0 0 1 {x + half:.2f} {top + half:.2f}V{top + height:.2f}Z'
    )


def icon(palette: dict[str, str], radius: float, prefix: str = '') -> str:
    left, right = CENTER_X - RADIUS_X, CENTER_X + RADIUS_X
    # The wall's outline: its top steps down where it is broken, its bottom follows the bend.
    top_left = curve(WALL_TOP, left, BROKEN_FROM_X - 3)
    # The break: rough steps down, as the ruin is.
    steps = [(-2.2, 2.6), (-1.3, 2.6), (-0.7, 6), (0.3, 6.6), (0.9, 10)]
    broken = [(BROKEN_FROM_X + across, WALL_TOP + down + bend(BROKEN_FROM_X + across)) for across, down in steps]
    top_right = curve(BROKEN_TOP, BROKEN_FROM_X + 1.5, right)
    bottom = list(reversed(curve(WALL_BOTTOM, left, right)))
    wall = path(top_left + broken + top_right + bottom)
    # The inside, seen over the wall: from the far rim of the oval down to the front wall's top.
    far_rim = [(x, WALL_TOP - 1 - (BEND * 1.2) * math.sqrt(max(0, 1 - ((x - CENTER_X) / RADIUS_X) ** 2))) for x, _ in curve(0, left, right)]
    inside = path(far_rim + list(reversed(curve(BROKEN_TOP + 4, left, right))))
    # The seats' rows, inside: two thin arcs.
    rows = ''.join(
        f'<path d="M{left + 4} {WALL_TOP + 1 + offset:.2f}Q{CENTER_X} {WALL_TOP - 8 + offset:.2f} {right - 4} {WALL_TOP + 1 + offset:.2f}" '
        f'fill="none" stroke="{palette["stone_shade"]}" stroke-width="0.8"/>'
        for offset in (2.5, 6)
    )
    openings = []
    for angle in ARCH_ANGLES:
        sine, cosine = math.sin(math.radians(angle)), math.cos(math.radians(angle))
        x = CENTER_X + (RADIUS_X - 1.5) * sine
        width = 3.8 * cosine
        for index, (tier_top, tier_bottom) in enumerate(TIERS):
            if 0 == index and x > BROKEN_FROM_X - 1:
                continue
            top = tier_top + 1 + bend(x)
            openings.append(arch(x, top, width, tier_bottom - tier_top - 1))
        if x < BROKEN_FROM_X - 3 and 0 == (angle // 18) % 2:
            openings.append(f'M{x - width / 3:.2f} {WALL_TOP + 1.6 + bend(x):.2f}h{width * 2 / 3:.2f}v2.2h{-width * 2 / 3:.2f}Z')
    # The cornices between tiers: a lighter line on the wall's face.
    cornices = ''.join(
        f'<path d="{"M" + "L".join(f"{x:.2f} {y:.2f}" for x, y in curve(level, left + 0.6, BROKEN_FROM_X - 3 if level < BROKEN_TOP else right - 0.6))}" '
        f'fill="none" stroke="{palette["stone_shade"]}" stroke-width="0.7"/>'
        for level in (ATTIC_BOTTOM, TIERS[1][0] - 0.5, TIERS[2][0] - 0.5)
    )
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="{prefix}sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{palette['sky_top']}"/>
      <stop offset="1" stop-color="{palette['sky_bottom']}"/>
    </linearGradient>
    <linearGradient id="{prefix}face" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="{palette['stone_shade']}"/>
      <stop offset="0.35" stop-color="{palette['stone']}"/>
      <stop offset="0.7" stop-color="{palette['stone']}"/>
      <stop offset="1" stop-color="{palette['stone_shade']}"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="{radius}" fill="url(#{prefix}sky)"/>
  <path d="{inside}" fill="{palette['inside']}"/>
  {rows}
  <path d="{wall}" fill="url(#{prefix}face)"/>
  {cornices}
  <path d="{''.join(openings)}" fill="{palette['openings']}"/>
</svg>
'''


if __name__ == '__main__':
    with open(sys.argv[1], 'w') as file:
        file.write(icon(PALETTE, 0 if '--square' in sys.argv else 14))
