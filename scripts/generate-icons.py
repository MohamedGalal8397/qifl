"""Generate the simple code-native notebook icon without external packages."""
from pathlib import Path
import struct
import zlib

target = Path(__file__).resolve().parents[1] / 'icons'
target.mkdir(exist_ok=True)
for size in (192, 512):
    pixels = bytearray()
    for y in range(size):
        pixels.append(0)
        for x in range(size):
            a, b = x / size, y / size
            color = (20, 125, 104)
            if .29 < a < .71 and .23 < b < .77:
                color = (255, 253, 245)
            if .35 < a < .39 and .23 < b < .77:
                color = (214, 226, 216)
            if .44 < a < .65 and any(abs(b - line) < .012 for line in (.37, .47, .57, .67)):
                color = (20, 125, 104)
            pixels.extend(color)
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(bytes(pixels))) + chunk(b'IEND', b'')
    (target / f'icon-{size}.png').write_bytes(png)
