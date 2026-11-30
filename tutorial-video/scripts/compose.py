"""Builds the tutorial video: screenshots + highlights + gentle zoom + captions + narration."""
import json, math, os, subprocess, sys
import numpy as np
import soundfile as sf
from PIL import Image, ImageDraw, ImageFilter, ImageFont

V = sys.argv[1]
OUT = sys.argv[2]
W, H, FPS = 1920, 1080, 25
LEAD, TAIL, XF = 0.55, 0.85, 0.45          # seconds before / after the voice; crossfade
AMBER = (245, 158, 11)
F = '/usr/share/fonts/opentype/inter/'
font = lambda w, s: ImageFont.truetype(F + {'b': 'Inter-Bold.otf', 's': 'Inter-SemiBold.otf', 'm': 'Inter-Medium.otf', 'r': 'Inter-Regular.otf'}[w], s)

scenes = json.load(open(f'{V}/scripts/scenes.json'))
shots = f'{V}/shots'

# ---------- share composite: the lesson slide with the share toolbar on top ----------
def share_composite():
    slide = Image.open(f'{shots}/14-slide.png').convert('RGB').resize((W, H))
    hud = Image.open(f'{shots}/hud.png').convert('RGB')
    hud = hud.crop((0, 0, hud.width, 56))
    x, y = W - hud.width - 24, 24
    sh = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle([x - 4, y - 2, x + hud.width + 6, y + hud.height + 10], 14, fill=(0, 0, 0, 120))
    sh = sh.filter(ImageFilter.GaussianBlur(10))
    out = Image.alpha_composite(slide.convert('RGBA'), sh)
    mask = Image.new('L', hud.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, hud.width - 1, hud.height - 1], 12, fill=255)
    out.paste(hud, (x, y), mask)
    return out.convert('RGB'), [x - 6, y - 6, hud.width + 12, hud.height + 12]

# ---------- title cards ----------
def bg_gradient():
    yy, xx = np.mgrid[0:H, 0:W]
    a = np.clip((xx / W) * 0.6 + (yy / H) * 0.4, 0, 1)[..., None]
    c1, c2 = np.array([11, 18, 36]), np.array([24, 38, 84])
    img = (c1 * (1 - a) + c2 * a).astype(np.uint8)
    im = Image.fromarray(img)
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse([1150, -300, 2300, 700], fill=(59, 130, 246, 70))
    return Image.alpha_composite(im.convert('RGBA'), glow.filter(ImageFilter.GaussianBlur(120)))

def logo(d, x, y, s):
    d.rounded_rectangle([x, y, x + s, y + s], int(s * 0.28), fill=(59, 102, 246))
    f = font('b', int(s * 0.5)); tw = d.textlength('C', font=f)
    d.text((x + (s - tw) / 2, y + s * 0.2), 'C', font=f, fill='white')

def card(kind):
    im = bg_gradient(); d = ImageDraw.Draw(im)
    if kind == 'intro':
        logo(d, 160, 300, 110)
        d.text((300, 312), 'Classroom', font=font('s', 44), fill=(226, 232, 240))
        d.text((300, 366), 'Web version · for teachers', font=font('m', 30), fill=(148, 163, 184))
        d.text((160, 470), 'Teaching a live class', font=font('b', 104), fill='white')
        d.text((164, 610), 'Sign in  ·  Start  ·  Hands & roster  ·  Share  ·  Whiteboard  ·  End', font=font('m', 36), fill=(147, 197, 253))
        d.text((164, 940), 'About 4 minutes', font=font('m', 28), fill=(148, 163, 184))
    else:
        logo(d, 160, 250, 90)
        d.text((160, 380), "You're ready to teach", font=font('b', 96), fill='white')
        items = ['Start class from your dashboard', 'Let students speak from the hands bar or the roster',
                 'Share a tab, a window or your screen', 'Teach on the whiteboard; add pictures and PDFs',
                 'Leave, or End class for everyone']
        for i, t in enumerate(items):
            y = 530 + i * 70
            d.ellipse([168, y + 12, 188, y + 32], fill=AMBER)
            d.text((214, y), t, font=font('m', 40), fill=(226, 232, 240))
        d.text((164, 960), 'Thank you for watching', font=font('m', 30), fill=(148, 163, 184))
    return im.convert('RGB')

# ---------- captions ----------
def caption_img(text, chapter=None):
    f = font('s', 44); fc = font('b', 24)
    tw = int(ImageDraw.Draw(Image.new('L', (1, 1))).textlength(text, font=f))
    w, h = tw + 80, 96 + (44 if chapter else 0)
    im = Image.new('RGBA', (w + 40, h + 40), (0, 0, 0, 0))
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle([20, 26, 20 + w, 26 + h], 22, fill=(0, 0, 0, 140))
    im = Image.alpha_composite(im, sh.filter(ImageFilter.GaussianBlur(12)))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([20, 20, 20 + w, 20 + h], 22, fill=(15, 23, 42, 238), outline=(51, 65, 85, 255), width=2)
    y = 20 + 24
    if chapter:
        d.text((60, y - 2), chapter.upper(), font=fc, fill=AMBER); y += 44
    d.rectangle([20, 40, 26, 20 + h - 20], fill=AMBER)
    d.text((60, y), text, font=f, fill='white')
    return im

def highlight_layer(boxes):
    lay = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    gd, d = ImageDraw.Draw(glow), ImageDraw.Draw(lay)
    for x, y, w, h in boxes:
        p = 8
        r = [x - p, y - p, x + w + p, y + h + p]
        gd.rounded_rectangle(r, 18, outline=AMBER + (200,), width=16)
        d.rounded_rectangle(r, 16, outline=AMBER + (255,), width=6)
    return Image.alpha_composite(glow.filter(ImageFilter.GaussianBlur(10)), lay)

ease = lambda u: 0.5 - 0.5 * math.cos(math.pi * min(1, max(0, u)))

# ---------- prepare scenes ----------
prepared, t = [], 0.0
for s in scenes:
    a, sr = sf.read(f'{V}/audio/{s["id"]}.wav')
    dur = LEAD + len(a) / sr + TAIL
    boxes = None
    if s.get('card'):
        base = card(s['card'])
    elif s['img'] == 'share-composite':
        base, hb = share_composite(); boxes = [hb]
    else:
        base = Image.open(f'{shots}/{s["img"]}.png').convert('RGB').resize((W, H))
        if 'box' in s: boxes = [s['box']]
        else:
            js = json.load(open(f'{shots}/{s["img"]}.json'))['boxes']
            js = [b for b in js if b['w'] < W * 0.98 or b['h'] < H * 0.5]
            boxes = [[b['x'], b['y'], b['w'], b['h']] for b in js if b['label']] or None
    if s['id'] == 'share2': boxes = None
    hl = highlight_layer(boxes) if boxes else None
    if boxes:
        x0 = min(b[0] for b in boxes); y0 = min(b[1] for b in boxes)
        x1 = max(b[0] + b[2] for b in boxes); y1 = max(b[1] + b[3] for b in boxes)
        center = ((x0 + x1) / 2, (y0 + y1) / 2)
        fit = min(W / max(1, (x1 - x0) * 1.5), H / max(1, (y1 - y0) * 1.6))
        zoom = min(s.get('zoom', 1.4), max(1.0, fit))
    else:
        center, zoom = (W / 2, H / 2), s.get('zoom', 1.0) if not s.get('card') else 1.0
        if s['id'] in ('wbpdf', 'share2'): zoom = 1.08
    cap = None
    if s.get('caption'):
        cap = caption_img(s['caption'], s.get('chapter'))
    cap_top = boxes is not None and center[1] > H * 0.58
    prepared.append(dict(s=s, start=t, dur=dur, base=base, hl=hl, center=center, zoom=zoom, cap=cap, cap_top=cap_top, audio=(a, sr)))
    t += dur - XF
total = prepared[-1]['start'] + prepared[-1]['dur']
print('total seconds', round(total, 1))

def render(p, lt):
    """Frame of scene p at local time lt."""
    img = p['base']
    if p['hl'] is not None:
        al = ease((lt - 0.9) / 0.5)
        if al > 0:
            pulse = 0.82 + 0.18 * math.sin(2 * math.pi * max(0, lt - 1.4) / 1.6)
            hl = p['hl'].copy()
            hl.putalpha(hl.getchannel('A').point(lambda v: int(v * al * pulse)))
            img = Image.alpha_composite(img.convert('RGBA'), hl).convert('RGB')
    z = 1 + (p['zoom'] - 1) * ease((lt - 0.4) / 1.6)
    if p['s'].get('card'):
        z = 1 + 0.03 * (lt / p['dur'])
    if z > 1.001:
        cw, ch = W / z, H / z
        cx = min(max(p['center'][0], cw / 2), W - cw / 2)
        cy = min(max(p['center'][1], ch / 2), H - ch / 2)
        # glide from the frame centre to the target centre while zooming in
        k = ease((lt - 0.4) / 1.6)
        cx = W / 2 + (cx - W / 2) * k; cy = H / 2 + (cy - H / 2) * k
        cx = min(max(cx, cw / 2), W - cw / 2); cy = min(max(cy, ch / 2), H - ch / 2)
        img = img.resize((W, H), Image.BICUBIC, box=(cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2))
    if p['cap'] is not None:
        al = ease((lt - 0.3) / 0.45) * ease((p['dur'] - XF - lt) / 0.35 + 1) if lt < p['dur'] else 0
        if al > 0:
            c = p['cap'].copy()
            c.putalpha(c.getchannel('A').point(lambda v: int(v * al)))
            y = 36 if p['cap_top'] else H - c.height - 40
            base = img.convert('RGBA'); base.alpha_composite(c, (60, y)); img = base.convert('RGB')
    return img

# ---------- audio ----------
sr = prepared[0]['audio'][1]
mix = np.zeros(int((total + 1) * sr))
for p in prepared:
    a = p['audio'][0]; i = int((p['start'] + LEAD) * sr)
    mix[i:i + len(a)] += a
# soft pad underneath (quiet, slow chords)
tt = np.arange(len(mix)) / sr
chords = [[220.0, 277.18, 329.63], [196.0, 246.94, 293.66], [174.61, 220.0, 261.63], [196.0, 246.94, 329.63]]
pad = np.zeros_like(mix); seg = 8.0
for k in range(int(total / seg) + 2):
    s0, s1 = int(k * seg * sr), int((k + 1) * seg * sr + 2 * sr)
    if s0 >= len(pad): break
    s1 = min(s1, len(pad)); x = tt[s0:s1] - k * seg
    env = np.clip(x / 2.5, 0, 1) * np.clip((seg + 2 - x) / 2.5, 0, 1)
    for f0 in chords[k % 4]:
        pad[s0:s1] += env * (np.sin(2 * np.pi * f0 * x) + 0.3 * np.sin(2 * np.pi * f0 * 2 * x + 0.5)) / 3
pad /= max(1e-6, np.abs(pad).max())
fade = np.clip(tt / 2, 0, 1) * np.clip((total - tt) / 3, 0, 1)
mix = mix + pad * fade * 10 ** (-30 / 20)
mix = mix / max(1, np.abs(mix).max() / 0.95)
sf.write(f'{V}/audio/mix.wav', mix, sr)

# ---------- video ----------
if os.environ.get('PREVIEW'):
    ids = os.environ['PREVIEW'].split(',')
    for p in prepared:
        if p['s']['id'] in ids:
            render(p, p['dur'] * 0.6).save(f"{V}/prev-{p['s']['id']}.png")
    sys.exit(0)
ff = subprocess.Popen(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                       '-i', f'{V}/audio/mix.wav', '-c:v', 'libx264', '-preset', 'slow', '-crf', os.environ.get('CRF', '20'), '-tune', 'stillimage',
                       '-pix_fmt', 'yuv420p', '-r', str(FPS), '-g', '50', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', OUT], stdin=subprocess.PIPE)
n = int(total * FPS)
for fi in range(n):
    tm = fi / FPS
    act = [p for p in prepared if p['start'] <= tm < p['start'] + p['dur']]
    if len(act) == 1:
        frame = render(act[0], tm - act[0]['start'])
    else:
        a, b = act[0], act[-1]
        u = ease((tm - b['start']) / XF)
        frame = Image.blend(render(a, tm - a['start']), render(b, tm - b['start']), u)
    if tm < 0.6: frame = Image.blend(Image.new('RGB', (W, H)), frame, tm / 0.6)
    if tm > total - 1.0: frame = Image.blend(Image.new('RGB', (W, H)), frame, max(0, (total - tm) / 1.0))
    ff.stdin.write(frame.tobytes())
    if fi % 500 == 0: print('frame', fi, '/', n, flush=True)
ff.stdin.close(); ff.wait()

# chapters + subtitles
def ts(x, srt=False):
    h, m = int(x // 3600), int(x % 3600 // 60); s = x % 60
    return f'{h:02d}:{m:02d}:{int(s):02d},{int((s % 1) * 1000):03d}' if srt else f'{m}:{int(s):02d}'
with open(f'{V}/chapters.txt', 'w') as fch:
    for p in prepared:
        if p['s'].get('chapter'): fch.write(f"{ts(p['start'] if p['start'] > 0 else 0)} {p['s']['chapter']}\n")
import re
with open(f'{V}/subtitles.srt', 'w') as fs:
    k = 1
    for p in prepared:
        a, sr = p['audio']; t0 = p['start'] + LEAD; d = len(a) / sr
        parts = [x.strip() for x in re.split(r'(?<=[.?!:])\s+', p['s']['text']) if x.strip()]
        tot = sum(len(x) for x in parts); c = t0
        for x in parts:
            dd = d * len(x) / tot
            fs.write(f'{k}\n{ts(c, True)} --> {ts(c + dd, True)}\n{x.replace(", Start class", " Start class").replace("press, ", "press ").replace("Open, ", "Open ").replace("from, ", "from ").replace("Press, ", "Press ").replace(", to give", " to give").replace("Lower, to", "Lower to").replace("P D F", "PDF")}\n\n')
            k += 1; c += dd
print('done', OUT)
