"""Install the native synthetic fixture in the disposable runner checkout only."""
import os
from pathlib import Path

assert os.environ.get("GITHUB_ACTIONS") == "true"
assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
# A debug console can cover the Windows desktop and activate its full-screen quiet rule.
# Use the same GUI subsystem as the distributed executable while retaining debug build times.
if os.environ["RUNNER_OS"] == "Windows":
    main = Path("src-tauri/src/main.rs")
    source = main.read_text(encoding="utf-8")
    guard = 'cfg_attr(not(debug_assertions), windows_subsystem = "windows")'
    assert guard in source
    main.write_text(source.replace(guard, 'windows_subsystem = "windows"'), encoding="utf-8")

lib = Path("src-tauri/src/lib.rs")
text = lib.read_text(encoding="utf-8")
anchor = "            app.manage(AppState { db });"
assert text.count(anchor) == 1
text = text.replace(anchor, anchor + "\n            notification_desktop::start(app.handle().clone());")
for module in ("notification_desktop", "notification_inbox"):
    text += f'\n#[path = "../../tests/native/{module}.rs"]\nmod {module};\n'
# Keep the native submission HRESULT in the test evidence without capturing mail or unrelated logs.
logger = "    tracing_subscriber::fmt()"
assert text.count(logger) == 1
text = text.replace(logger, logger + '\n        .with_ansi(false).with_writer(std::fs::File::create(std::path::Path::new(env!("WAFT_NOTIFICATION_SMOKE_DIR")).join("native.log")).unwrap())')
text = text.replace('"waftmail=info".into()', '"waftmail_lib::mail_notifications=debug".into()')
lib.write_text(text, encoding="utf-8")
