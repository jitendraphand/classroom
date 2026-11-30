# Friendly illustrated "webcam" loops (Chromium fake camera files, .y4m).
import math, subprocess, sys, os
from PIL import Image, ImageDraw, ImageFilter
OUT = sys.argv[1]
W, H, FPS, N = 640, 480, 10, 40
people = {
  'teacher': ((214, 232, 245), (120, 150, 190), (92, 64, 51), (240, 200, 170), (40, 60, 90)),
  's1': ((250, 228, 214), (230, 160, 120), (40, 30, 30), (225, 180, 145), (200, 70, 90)),
  's2': ((222, 240, 222), (130, 190, 140), (30, 25, 25), (200, 150, 115), (50, 110, 170)),
  's3': ((240, 230, 250), (170, 140, 210), (60, 40, 30), (235, 190, 160), (230, 150, 40)),
  's4': ((252, 244, 214), (220, 190, 110), (25, 20, 20), (190, 140, 105), (40, 150, 120)),
  's5': ((216, 236, 240), (110, 170, 185), (80, 50, 35), (245, 205, 175), (120, 80, 170)),
  's6': ((245, 222, 230), (210, 140, 160), (35, 28, 28), (210, 165, 130), (60, 60, 70)),
}
for name, (bg, wall, hair, skin, shirt) in people.items():
    path = os.path.join(OUT, name + '.y4m')
    p = subprocess.Popen(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-pix_fmt', 'yuv420p', path], stdin=subprocess.PIPE)
    for i in range(N):
        t = i / N * 2 * math.pi
        dx, dy = 6 * math.sin(t), 3 * math.sin(2 * t)
        im = Image.new('RGB', (W, H), bg)
        d = ImageDraw.Draw(im)
        # room: shelf + window
        d.rectangle([0, 0, W, 150], fill=wall)
        d.rectangle([420, 40, 560, 140], fill=tuple(min(255, c + 40) for c in wall))
        d.rectangle([60, 120, 230, 132], fill=tuple(max(0, c - 50) for c in wall))
        for k, col in enumerate([(200, 80, 80), (80, 120, 200), (90, 170, 110)]):
            d.rectangle([75 + k * 30, 70, 98 + k * 30, 120], fill=col)
        im = im.filter(ImageFilter.GaussianBlur(4))
        d = ImageDraw.Draw(im)
        cx, cy = W / 2 + dx, 215 + dy
        d.ellipse([cx - 175, cy + 120, cx + 175, cy + 420], fill=shirt)            # shoulders
        d.rectangle([cx - 32, cy + 70, cx + 32, cy + 140], fill=skin)              # neck
        d.ellipse([cx - 82, cy - 95, cx + 82, cy + 115], fill=skin)                # face
        d.chord([cx - 90, cy - 112, cx + 90, cy + 40], 180, 360, fill=hair)        # hair
        blink = (i % 20) == 0
        for ex in (-30, 30):
            if blink: d.line([cx + ex - 9, cy + 10, cx + ex + 9, cy + 10], fill=(40, 30, 30), width=3)
            else: d.ellipse([cx + ex - 7, cy + 3, cx + ex + 7, cy + 17], fill=(40, 30, 30))
        d.arc([cx - 28, cy + 35, cx + 28, cy + 70], 20, 160, fill=(150, 70, 70), width=4)  # smile
        p.stdin.write(im.tobytes())
    p.stdin.close(); p.wait()
    print(name, os.path.getsize(path))
