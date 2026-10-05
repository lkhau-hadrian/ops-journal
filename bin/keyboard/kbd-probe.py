# Read-only: ask the Keychron which VIA protocol it speaks and its current lighting.
import hid
VID, PID = 0x3434, 0x0913
dev = next((d for d in hid.enumerate(VID, PID) if d["usage_page"] == 0xFF60 and d["usage"] == 0x61), None)
if not dev: raise SystemExit("raw HID interface not found")
h = hid.device(); h.open_path(dev["path"]); h.set_nonblocking(False)
def ask(*b):
    pkt = [0x00] + list(b) + [0] * (32 - len(b))
    h.write(pkt); r = h.read(32, 1000); return r
r = ask(0x01)                     # id_get_protocol_version
print("protocol:", r[:3] and (r[1] << 8 | r[2]), r[:4])
# VIA v3 custom value get: channel 3 = qmk_rgb_matrix; 1 brightness, 2 effect, 3 speed, 4 colour (h,s)
for vid, name in [(1, "brightness"), (2, "effect"), (3, "speed"), (4, "colour")]:
    r = ask(0x08, 0x03, vid); print(f"rgb_matrix {name}:", r[:6])
# legacy (v1/v2) lighting get: 0x81..0x84
for vid, name in [(0x81, "brightness"), (0x82, "effect"), (0x83, "speed"), (0x84, "colour")]:
    r = ask(0x08, vid); print(f"legacy {name}:", r[:5])
h.close()
