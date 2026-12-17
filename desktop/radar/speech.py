"""Recognize one bounded 16 kHz mono WAV, printing JSON timed segments."""

import json
import struct
import sys
import wave
from pathlib import Path

import numpy as np
import sherpa_onnx

if len(sys.argv) != 3:
    raise SystemExit('Usage: speech.py MODEL_DIR INPUT.wav')
root, source = Path(sys.argv[1]), Path(sys.argv[2])
with wave.open(str(source), 'rb') as audio:
    if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 16000):
        raise SystemExit('Expected 16 kHz mono PCM')
    pcm = audio.readframes(audio.getnframes())
if not pcm or len(pcm) > 600 * 32000:
    raise SystemExit('Input too short or too long')
recognizer = sherpa_onnx.OfflineRecognizer.from_zipformer_ctc(
    model=str(root / 'model.int8.onnx'), tokens=str(root / 'tokens.txt'), num_threads=2
)
WINDOW = 20 * 16000 * 2  # 20 seconds of signed 16-bit mono
segments = []
for offset in range(0, len(pcm), WINDOW):
    chunk = pcm[offset:offset + WINDOW]
    if len(chunk) < 16000:
        break
    stream = recognizer.create_stream()
    stream.accept_waveform(16000, np.frombuffer(chunk, dtype='<i2').astype(np.float32) / 32768)
    recognizer.decode_stream(stream)
    text = stream.result.text.strip()
    if text:
        start_ms = offset * 1000 // 32000
        segments.append({'startMs': start_ms, 'endMs': (offset + len(chunk)) * 1000 // 32000, 'text': text})
json.dump(segments, sys.stdout, ensure_ascii=False)
