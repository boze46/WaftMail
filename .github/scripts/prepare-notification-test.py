"""Install the native synthetic fixture in the disposable runner checkout only."""
import os
from pathlib import Path

assert os.environ.get("GITHUB_ACTIONS") == "true"
assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
lib = Path("src-tauri/src/lib.rs")
text = lib.read_text(encoding="utf-8")
anchor = "            app.manage(AppState { db });"
assert text.count(anchor) == 1
text = text.replace(anchor, anchor + "\n            notification_desktop::start(app.handle().clone());")
for module in ("notification_desktop", "notification_inbox"):
    text += f'\n#[path = "../../tests/native/{module}.rs"]\nmod {module};\n'
lib.write_text(text, encoding="utf-8")
