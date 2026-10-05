# Keyboard backlight

Mission Control lights the Keychron V1 Max in the project colour of the ticket
you open (`/api/kbd`, called from the ticket and notes pages). Only the key you
press lights, then fades: the firmware's Solid Reactive Simple effect.

The app runs the copies in `~/.ops/`. To set them up on a new machine:

```sh
python3 -m venv ~/.ops/kbd-venv && ~/.ops/kbd-venv/bin/pip install hidapi
cp bin/keyboard/kbd-color.py bin/keyboard/kbd-probe.py bin/keyboard/kbd-colors.json ~/.ops/
```

- `kbd-color.py '#2438ff'` sets a colour. `--restore` puts back the lighting from before the first run.
- `kbd-probe.py` reads the protocol version and current lighting, and changes nothing.
- `kbd-colors.json` holds per-project values tuned by eye, because LEDs don't show colour the way a screen does. A colour that isn't in the table is converted through linear light instead.

Nothing is written to the keyboard's memory, so unplugging it brings back its
own setting. It only works over USB, because the VIA raw HID channel isn't there
over Bluetooth or the 2.4 GHz dongle.
