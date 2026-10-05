# Set the Keychron V1 Max backlight so each key you press lights in one colour, over VIA (protocol v3).
#   kbd-color.py '#2438ff'      pressed keys light in that colour
# Effect numbers follow the firmware's enabled list (keychron/v1_max/info.json in
# QMK order): 1 solid ... 18 solid_reactive_simple (only the key you press lights,
# then fades) ... 22 solid_splash (a ripple out from each key; too busy).
RIPPLE = 18
# Effect speed: for the reactive effect, lower means a pressed key stays lit
# longer. 127 was the keyboard's own setting; 90 holds the glow a little longer.
SPEED = 90
#   kbd-color.py --restore      back to what was saved at first run
# Writes are not saved to the keyboard's memory: unplugging it brings back its own setting.
import hid, json, os, sys, colorsys
VID, PID = 0x3434, 0x0913
STATE = os.path.expanduser("~/.ops/kbd-original.json")
dev = next((d for d in hid.enumerate(VID, PID) if d["usage_page"] == 0xFF60 and d["usage"] == 0x61), None)
if not dev: sys.exit("keyboard not found")
h = hid.device(); h.open_path(dev["path"])
def tx(*b):
    h.write([0x00] + list(b) + [0] * (32 - len(b))); return h.read(32, 1000)
get = lambda vid: tx(0x08, 0x03, vid)[3:5]
set_ = lambda vid, *v: tx(0x07, 0x03, vid, *v)
if not os.path.exists(STATE):
    json.dump({"brightness": get(1)[0], "effect": get(2)[0], "speed": get(3)[0], "hue": get(4)[0], "sat": get(4)[1]}, open(STATE, "w"))
if sys.argv[1:2] == ["--hs"]:
    set_(2, RIPPLE); set_(4, int(sys.argv[2]), int(sys.argv[3])); set_(1, 255); print("hue", sys.argv[2], "sat", sys.argv[3])
elif sys.argv[1:] == ["--restore"]:
    o = json.load(open(STATE)); set_(1, o["brightness"]); set_(2, o["effect"]); set_(3, o["speed"]); set_(4, o["hue"], o["sat"]); print("restored", o)
else:
    c = sys.argv[1].lstrip("#").lower()
    # A per-project table tuned by eye wins (LEDs don't show colour like a screen).
    TABLE = os.path.expanduser("~/.ops/kbd-colors.json")
    tuned = json.load(open(TABLE)).get("#" + c) if os.path.exists(TABLE) else None
    val = 255
    if tuned: hue, sat, val = tuned["hue"], tuned["sat"], tuned.get("val", 255)
    else:
        # Otherwise convert through the LED's linear light, not the screen's curve.
        lin = lambda x: x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4
        r, g, b = (lin(int(c[i:i + 2], 16) / 255) for i in (0, 2, 4))
        hh, ss, _ = colorsys.rgb_to_hsv(r, g, b)
        hue, sat = round(hh * 255) % 256, round(ss * 255)
    set_(2, RIPPLE)       # effect: the pressed key lights in the colour
    set_(3, SPEED)        # and stays lit a tad longer
    set_(4, hue, sat)     # colour
    set_(1, val)          # brightness (tuned per project when the LED reads too bright)
    print(f"#{c} -> hue {hue} sat {sat}")
h.close()
