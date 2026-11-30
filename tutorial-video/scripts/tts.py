import json, sys, soundfile as sf, numpy as np
from kokoro_onnx import Kokoro
V = sys.argv[1]
k = Kokoro(f'{V}/tts/kokoro-v1.0.onnx', f'{V}/tts/voices-v1.0.bin')
scenes = json.load(open(f'{V}/scripts/scenes.json'))
only = sys.argv[2:] 
for s in scenes:
    if only and s['id'] not in only: continue
    audio, sr = k.create(s['text'], voice=s.get('voice', 'am_michael'), speed=0.9, lang='en-us')
    # gentle fade in/out, normalise to -1 dBFS peak
    audio = audio / max(1e-6, np.abs(audio).max()) * 0.89
    sf.write(f'{V}/audio/{s["id"]}.wav', audio, sr)
    print(s['id'], round(len(audio) / sr, 2))
