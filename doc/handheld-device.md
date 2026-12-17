# The handheld device (MC3190)

What the handheld is and how it behaves, for whoever looks after the devices or changes the device app. How the
store uses it is in [handheld-storekeeper-guide.md](./handheld-storekeeper-guide.md); the jobs and the server side in
[handheld.md](./handheld.md); the device app, HHDC Link and the station setup in [hhdc/README.md](../hhdc/README.md).

## The device

| | |
| --- | --- |
| Model | Motorola (now Zebra) **MC3190**, 1D laser scanner, 38-key keypad, 320 × 320 screen (a form gets **318 × 269**, 96 DPI) |
| System | **Windows CE 6.0**, .NET Compact Framework 3.5 in ROM, 128 MB RAM |
| Link to the PC | **USB cradle only**, through Windows Mobile Device Center (WMDC) and RAPI on the station PC. Wi-Fi is not used: the app needs no network. |
| Scanner | Zebra **DataWedge** types each scan into the focused box, ending with Enter |
| Clock | Often reads 2009 (after a battery loss). Nothing depends on it: the station stamps results with the PC's time. |

## Memory: what survives what

Sleeping (one press of the power button) loses nothing; how staff switch it off and restart it is in the store
guide. Only the flash folder **`\Application`** survives a cold boot or a flat battery; everything else, including
`\Windows`, is RAM and is rebuilt or lost.

| Event | What happens |
| --- | --- |
| **Warm boot** (hold power about 5 s) | Programs restart; RAM files stay. DataWedge may not restart (below). |
| **Cold boot** (1 + 9 + power) or flat / removed battery | RAM is wiped. Kia Motors Handheld and its jobs survive (in `\Application`); the legacy HHDC app does not. |

The legacy `HHDC.exe` (`\Program Files\HHDCSetup`), with its SQL CE 3.5 and .NET CF 2.0, was installed into RAM by CAB
in 2009, and nothing restores it after a cold boot. So no cold boot on a handheld the store still uses the legacy app
on, and the store guide tells staff never to let the battery run flat. How long RAM lasts with the battery out has not
been measured.

## What the app keeps on the device

Everything in **`\Application\Danamotors`** (the folder kept its pre-2026-11-10 name so sheets on a device are not
lost):

- `KMHH.exe`, the app, installed and updated by the station when its copy differs.
- `Kia Motors Handheld.lnk`, a copy of the shortcut. `\Application\StartUpCtl\OnReset\OnReset_KMHH.txt` copies it to
  the desktop and Start > Programs (`\Windows\Programs`; CE 6 here has no `\Windows\Start Menu`) at every restart,
  warm or cold, since `\Windows` is rebuilt.
- `device.txt`, the handheld's id, written at first dock. The web names the handheld from it (MC3190-1, -2 …).
- `sheets\`, the jobs: `.sheet` / `.counts` (count sheets) and `.hdoc` / `.hlog` (picking, MIT). Each entry is appended and saved
  at once, so a battery loss costs at most the entry being typed.
- `parts.txt` (every Part Master number, for "Part not found"), `settings.txt` (scan mode), `timing.log`.

The station refuses to install anywhere but `\Application`: the first RAPI calls after docking can fail, and a
fallback to a RAM folder would lose the app at the next cold boot.

## Scanner (DataWedge)

`\Windows\StartUp\DataWedge.lnk` should start DataWedge at boot, but after a warm boot it was often not running, and
the trigger then gives no beam. The app checks the process list when it starts and when a job is opened, starts
`\Program Files\DataWedge\DataWedge.exe` if missing, and writes `scanner: ...` to `timing.log`. The first trigger
pull a few seconds later may still do nothing while DataWedge starts.

## Device app constraints

- C# 5 and .NET CF 3.5 (no LINQ, `Func<>`, `int.TryParse`); see [hhdc/README.md](../hhdc/README.md).
- Icons must be plain bitmap `.ico` (16 and 32 px): CE 6 cannot read PNG-compressed icons and shows a blank
  shortcut. The device exe uses `hhdc/res/kmhh-ce.ico` (built by `res/make_ce_icon.py`).
- Large sheets work: 38,723 parts in 1,040 bins open in about 3.4 s.
