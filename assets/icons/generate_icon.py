#!/usr/bin/env python3
"""Generate professional ARISE app icons using PIL."""
from PIL import Image, ImageDraw, ImageFilter
import os
import math

def create_icon(size):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    
    # iOS rounded rectangle mask
    corner_radius = size * 0.2175
    
    # Create base with gradient background
    base = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    base_draw = ImageDraw.Draw(base)
    
    # Deep midnight gradient
    for y in range(size):
        ratio = y / size
        # #0a1628 -> #06101f -> #020812
        r = int(10 * (1 - ratio) + 6 * ratio * 0.5 + 2 * ratio)
        g = int(22 * (1 - ratio) + 16 * ratio * 0.5 + 8 * ratio)
        b = int(40 * (1 - ratio) + 31 * ratio * 0.5 + 18 * ratio)
        base_draw.line([(0, y), (size, y)], fill=(r, g, b, 255))
    
    # Apply rounded corners mask
    mask = Image.new('L', (size, size), 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.rounded_rectangle([0, 0, size, size], radius=corner_radius, fill=255)
    base.putalpha(mask)
    
    # Subtle radial highlight on background
    highlight = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    h_draw = ImageDraw.Draw(highlight)
    h_draw.ellipse([size*0.1, size*0.0, size*0.9, size*0.45], fill=(10, 30, 60, 60))
    highlight = highlight.filter(ImageFilter.GaussianBlur(radius=size*0.12))
    base = Image.alpha_composite(base, highlight)
    
    # Subtle top rim light
    rim = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    r_draw = ImageDraw.Draw(rim)
    for i in range(int(size*0.15)):
        alpha = int(30 * (1 - i / (size*0.15)))
        r_draw.line([(0, i), (size, i)], fill=(255, 255, 255, alpha))
    base = Image.alpha_composite(base, rim)
    
    draw = ImageDraw.Draw(base)
    cx, cy = size // 2, int(size * 0.52)
    diamond = size * 0.27
    
    # Ambient glow behind gem (on base)
    glow_layer = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    g_draw = ImageDraw.Draw(glow_layer)
    g_draw.ellipse([cx - size*0.42, cy - size*0.38, cx + size*0.42, cy + size*0.28], 
                   fill=(0, 255, 247, 25))
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(radius=size*0.15))
    base = Image.alpha_composite(base, glow_layer)
    draw = ImageDraw.Draw(base)
    
    # Outer diamond ring
    ring_size = diamond * 1.1
    ring_points = [
        (cx, cy - ring_size),
        (cx + ring_size, cy),
        (cx, cy + ring_size),
        (cx - ring_size, cy)
    ]
    draw.polygon(ring_points, fill=None, outline=(0, 229, 216, 90), width=max(1, size//340))
    
    # Main gem - bottom facet (shadow gradient simulation)
    bottom_points = [
        (cx, cy),
        (cx + diamond, cy),
        (cx, cy + diamond),
        (cx - diamond, cy)
    ]
    draw.polygon(bottom_points, fill=(0, 61, 58, 200))
    
    # Main gem - top facet (main color)
    top_points = [
        (cx, cy - diamond),
        (cx + diamond, cy),
        (cx, cy),
        (cx - diamond, cy)
    ]
    draw.polygon(top_points, fill=(0, 201, 184, 255))
    
    # Top highlight facet
    highlight_points = [
        (cx, cy - diamond),
        (cx + int(diamond*0.7), cy),
        (cx, cy - int(diamond*0.25)),
        (cx - int(diamond*0.7), cy)
    ]
    draw.polygon(highlight_points, fill=(125, 249, 255, 180))
    
    # Left facet highlight
    left_points = [
        (cx - diamond, cy),
        (cx - int(diamond*0.23), cy),
        (cx, cy - int(diamond*0.62)),
        (cx, cy + int(diamond*0.31))
    ]
    draw.polygon(left_points, fill=(255, 255, 255, 50))
    
    # Right facet shadow
    right_points = [
        (cx + diamond, cy),
        (cx + int(diamond*0.23), cy),
        (cx, cy + int(diamond*0.31)),
        (cx, cy - int(diamond*0.62))
    ]
    draw.polygon(right_points, fill=(0, 61, 58, 80))
    
    # Center core with radial gradient simulation
    core_radius = int(size * 0.055)
    # Core glow layers
    for i, (r, alpha) in enumerate([(core_radius*1.4, 25), (core_radius*1.2, 50), (core_radius, 100)]):
        draw.ellipse([cx-r, cy-r, cx+r, cy+r], fill=(0, 255, 247, alpha))
    
    # Core center bright
    draw.ellipse([cx-core_radius, cy-core_radius, cx+core_radius, cy+core_radius], 
                 fill=(255, 255, 255, 230))
    
    # Core inner gem color
    inner_core = int(core_radius * 0.65)
    draw.ellipse([cx-inner_core, cy-inner_core, cx+inner_core, cy+inner_core], 
                 fill=(0, 201, 184, 255))
    
    # Core ring
    draw.ellipse([cx-core_radius, cy-core_radius, cx+core_radius, cy+core_radius], 
                 fill=None, outline=(255, 255, 255, 90), width=max(1, size//512))
    
    # Facet lines
    line_width = max(1, size//680)
    facet_color = (255, 255, 255, 50)
    draw.line([(cx, cy - diamond), (cx, cy)], fill=facet_color, width=line_width)
    draw.line([(cx - diamond, cy), (cx, cy)], fill=facet_color, width=line_width)
    draw.line([(cx + diamond, cy), (cx, cy)], fill=facet_color, width=line_width)
    draw.line([(cx, cy), (cx, cy + diamond)], fill=facet_color, width=line_width)
    
    # Corner accents
    accent = int(size * 0.117)
    accent_len = int(size * 0.078)
    accent_w = max(1, size//680)
    accent_color = (0, 255, 247, 40)
    
    # TL
    draw.line([(accent, accent), (accent, accent + accent_len)], fill=accent_color, width=accent_w)
    draw.line([(accent, accent), (accent + accent_len, accent)], fill=accent_color, width=accent_w)
    # TR
    draw.line([(size - accent, accent), (size - accent - accent_len, accent)], fill=accent_color, width=accent_w)
    draw.line([(size - accent, accent), (size - accent, accent + accent_len)], fill=accent_color, width=accent_w)
    # BL
    draw.line([(accent, size - accent), (accent, size - accent - accent_len)], fill=accent_color, width=accent_w)
    draw.line([(accent, size - accent), (accent + accent_len, size - accent)], fill=accent_color, width=accent_w)
    # BR
    draw.line([(size - accent, size - accent), (size - accent - accent_len, size - accent)], fill=accent_color, width=accent_w)
    draw.line([(size - accent, size - accent), (size - accent, size - accent - accent_len)], fill=accent_color, width=accent_w)
    
    # Bottom subtle arc
    arc_y = int(size * 0.83)
    draw.arc([int(size*0.195), arc_y - 40, int(size*0.805), arc_y + 40], 
             start=0, end=180, fill=(0, 229, 216, 35), width=max(1, size//512))
    
    return base

sizes = {
    'icon-192.png': 192,
    'icon-512.png': 512,
    'apple-touch-icon.png': 180,
    'favicon-32.png': 32,
}

output_dir = os.path.dirname(os.path.abspath(__file__))
for name, size in sizes.items():
    icon = create_icon(size)
    path = os.path.join(output_dir, name)
    icon.save(path, 'PNG')
    print(f'Generated {name} ({size}x{size})')

print('Done!')