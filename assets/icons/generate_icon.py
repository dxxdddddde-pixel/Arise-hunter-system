#!/usr/bin/env python3
"""Generate professional ARISE app icons using PIL."""
from PIL import Image, ImageDraw, ImageFilter
import os

def create_icon(size):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    
    # Rounded rectangle background (iOS icon mask)
    corner_radius = size * 0.215
    # Dark gradient background
    for y in range(size):
        ratio = y / size
        r = int(6 + ratio * 10)
        g = int(20 + ratio * 16)
        b = int(36 + ratio * 14)
        draw.line([(0, y), (size, y)], fill=(r, g, b, 255))
    
    # Apply rounded corners mask
    mask = Image.new('L', (size, size), 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.rounded_rectangle([0, 0, size, size], radius=corner_radius, fill=255)
    img.putalpha(mask)
    
    # Re-draw on masked image
    draw = ImageDraw.Draw(img)
    
    # Subtle radial highlight
    highlight = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    h_draw = ImageDraw.Draw(highlight)
    h_draw.ellipse([size*0.1, size*0.05, size*0.9, size*0.55], fill=(10, 42, 74, 80))
    highlight = highlight.filter(ImageFilter.GaussianBlur(radius=size*0.08))
    img = Image.alpha_composite(img, highlight)
    draw = ImageDraw.Draw(img)
    
    # Center coordinates
    cx, cy = size // 2, size // 2
    diamond_size = size * 0.26
    
    # Outer glow layers
    for i, (alpha, scale) in enumerate([(30, 1.15), (50, 1.08), (70, 1.02)]):
        glow_size = diamond_size * scale
        points = [
            (cx, cy - glow_size),
            (cx + glow_size, cy),
            (cx, cy + glow_size),
            (cx - glow_size, cy)
        ]
        draw.polygon(points, fill=(79, 239, 255, alpha))
    
    # Main diamond with gradient simulation
    main_points = [
        (cx, cy - diamond_size),
        (cx + diamond_size, cy),
        (cx, cy + diamond_size),
        (cx - diamond_size, cy)
    ]
    draw.polygon(main_points, fill=(0, 180, 216, 255))
    
    # Inner cut (creates gem facet look)
    inner_size = diamond_size * 0.55
    inner_points = [
        (cx, cy - inner_size),
        (cx + inner_size, cy),
        (cx, cy + inner_size),
        (cx - inner_size, cy)
    ]
    draw.polygon(inner_points, fill=(6, 20, 34, 255))
    
    # Center spark
    spark_radius = size * 0.032
    draw.ellipse([cx - spark_radius, cy - spark_radius, cx + spark_radius, cy + spark_radius], fill=(255, 255, 255, 230))
    spark_inner = size * 0.018
    draw.ellipse([cx - spark_inner, cy - spark_inner, cx + spark_inner, cy + spark_inner], fill=(0, 180, 216, 255))
    
    # Subtle scan lines at bottom
    line_y_start = int(size * 0.68)
    for i in range(3):
        y = line_y_start + i * int(size * 0.04)
        draw.line([(int(size*0.1), y), (int(size*0.9), y)], fill=(79, 239, 255, 25), width=max(1, size//512))
    
    return img

# Generate all required sizes
sizes = {
    'icon-192.png': 192,
    'icon-512.png': 512,
    'apple-touch-icon.png': 180,  # Used by build to generate 120x120 and 180x180
    'favicon-32.png': 32,
}

output_dir = os.path.dirname(os.path.abspath(__file__))
for name, size in sizes.items():
    icon = create_icon(size)
    path = os.path.join(output_dir, name)
    icon.save(path, 'PNG')
    print(f'Generated {name} ({size}x{size})')

print('Done!')