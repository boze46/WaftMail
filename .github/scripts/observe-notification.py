"""Observe an installed Waft window, the OS banner pixels and the system audio output."""
import csv
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time

from PIL import ImageGrab

root = Path(os.environ["WAFT_NOTIFICATION_SMOKE_DIR"])
mac = sys.platform == "darwin"
assert os.environ["RUNNER_ENVIRONMENT"] == "github-hosted"


def wait_file(name, timeout=45):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        file = root / (name + ".json")
        if file.exists():
            return json.loads(file.read_text(encoding="utf-8"))
        time.sleep(.15)
    raise RuntimeError(f"Timed out waiting for {name}")


def allow_on_mac():
    import AppKit
    import Quartz as ax

    def attribute(node, key):
        code, value = ax.AXUIElementCopyAttributeValue(node, key, None)
        return value if code == 0 else None

    for app in AppKit.NSWorkspace.sharedWorkspace().runningApplications():
        identifier = (app.bundleIdentifier() or "").lower()
        if not any(s in identifier for s in ("notificationcenter", "usernotification", "usernot", "coreservicesuiagent")):
            continue
        element = ax.AXUIElementCreateApplication(app.processIdentifier())
        for window in attribute(element, "AXWindows") or []:
            queue, labels, buttons = [window], [], []
            for _ in range(500):
                if not queue:
                    break
                node = queue.pop()
                label = " ".join(str(attribute(node, k) or "") for k in ("AXTitle", "AXDescription", "AXValue")).strip()
                if label:
                    labels.append(label)
                if attribute(node, "AXRole") in ("AXButton", "AXMenuItem", "AXMenuButton"):
                    buttons.append((label.lower().strip(), node))
                queue.extend(attribute(node, "AXChildren") or [])
            if "waft" not in " ".join(labels).lower():
                continue
            (root / "consent-ui.txt").write_text("\n".join(labels), encoding="utf-8")
            for target in ("allow", "options", "show"):
                for label, node in buttons:
                    if target in label and "don’t" not in label and "don't" not in label and "disallow" not in label:
                        if ax.AXUIElementPerformAction(node, "AXPress") == 0:
                            return


def windows_audio():
    import pyaudiowpatch as pa
    import numpy as np
    try:
        with pa.PyAudio() as audio:
            device = audio.get_default_wasapi_loopback()
            (root / "audio-device.txt").write_text(device["name"], encoding="utf-8")
            with audio.open(format=pa.paInt16, channels=int(device["maxInputChannels"]),
                            rate=int(device["defaultSampleRate"]), input=True, frames_per_buffer=1024,
                            input_device_index=device["index"]) as stream, (root / "levels.csv").open("w", buffering=1) as out:
                while True:
                    values = np.frombuffer(stream.read(1024, exception_on_overflow=False), dtype="<i2").astype(float) / 32768
                    print(time.time(), math.sqrt(np.mean(values ** 2)), len(values), sep=",", file=out)
    except Exception as error:
        (root / "audio-error.txt").write_text(str(error), encoding="utf-8")


def frames(label, seconds):
    samples = []
    until = time.monotonic() + seconds
    previous = None
    while time.monotonic() < until:
        image = ImageGrab.grab().convert("RGB")
        width, height = image.size
        # Native banners are at the top right on macOS and bottom right on Windows.
        box = (max(0, width - 850), 0 if mac else max(0, height - 520), width, min(height, 520) if mac else height)
        crop = image.crop(box)
        pixels = crop.tobytes()
        if pixels != previous:
            name = root / f"{label}-{len(samples)}.png"
            crop.save(name)
            samples.append(name)
            previous = pixels
        time.sleep(.22)
    return samples


def contains_banner(files):
    for path in files:
        cmd = [tesseract, str(path), "stdout", "--psm", "11"]
        text = subprocess.check_output(cmd, stderr=subprocess.DEVNULL, text=True)
        path.with_suffix(".txt").write_text(text, encoding="utf-8")
        body = " ".join(text.lower().split())
        if "you have new mail" in body:
            return path.name
    return None


initial = wait_file("permission-before")
if mac and initial["state"] == "notDetermined":
    for _ in range(50):
        if (root / "permission-after.json").exists():
            break
        allow_on_mac()
        time.sleep(.45)
    if not (root / "permission-after.json").exists():
        ImageGrab.grab().save(root / "consent-screen.png")
permission = wait_file("permission-after", 5)
assert wait_file("ready-import")["minimized"]
tesseract = shutil.which("tesseract") or str(Path(os.environ.get("ProgramFiles", "")) / "Tesseract-OCR" / "tesseract.exe")
if mac:
    recorder = subprocess.Popen([str(root.parent / "waft-audio"), str(root / "levels.csv")])
else:
    threading.Thread(target=windows_audio, daemon=True).start()
time.sleep(2)
(root / "import").touch()
history = wait_file("import")
silent_frames = frames("history", 4)
assert wait_file("ready-deliver")["minimized"]
(root / "deliver").touch()
mail = wait_file("deliver")
delivery_frames = frames("new-mail", 7)
# Calibrate the measuring path after the observation window with an independent known sound.
calibration = time.time()
if mac:
    subprocess.run(["afplay", "/System/Library/Sounds/Glass.aiff"], check=False)
else:
    import winsound
    winsound.PlaySound(str(Path(os.environ["WINDIR"]) / "Media" / "Windows Notify System Generic.wav"),
                       winsound.SND_FILENAME | winsound.SND_NODEFAULT)
time.sleep(1)
if mac:
    recorder.terminate()
levels = root / "levels.csv"
rows = []
if levels.exists():
    with levels.open() as file:
        rows = [(float(t), float(rms), int(n)) for t, rms, n in csv.reader(file) if n and rms]
def level(start, duration):
    samples = [r for t, r, _ in rows if start <= t <= start + duration]
    return {"buffers": len(samples), "peakRms": max(samples, default=0)}
baseline = level(history["timeMs"] / 1000, 3.6)
sound = level(mail["timeMs"] / 1000, 5)
control = level(calibration, 3)
banner = contains_banner(delivery_frames)
historical_banner = contains_banner(silent_frames)
report = dict(permission=permission, history=history, mail=mail, banner=banner, historicalBanner=historical_banner,
              historyAudio=baseline, notificationAudio=sound, calibrationAudio=control,
              soundObserved=control["peakRms"] > .0005 and sound["peakRms"] > max(.0005, baseline["peakRms"] * 4))
(root / "observation.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
print(json.dumps(report, indent=2), flush=True)
assert wait_file("finished")["ok"]
assert history["requested"] is False and mail["requested"] and not mail["duplicate"]
assert historical_banner is None and baseline["peakRms"] < .0005, "Historical import produced a banner or sound"
assert banner, "No visible new-mail banner matched the isolated desktop screenshots"
assert report["soundObserved"], "No new-mail sound measured against calibrated system audio"
