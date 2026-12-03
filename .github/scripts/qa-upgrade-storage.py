import hashlib
import json
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

version, db, snapshot = sys.argv[1:]
before = version == "0.2.8"
schema = 7 if before else 8
marker = "Waft 0.2.9 synthetic upgrade draft"
snapshot_path = Path(snapshot)

with closing(sqlite3.connect(Path(db).resolve().as_uri() + "?mode=rw", uri=True, timeout=10)) as conn:
    deadline = time.monotonic() + 25
    while True:
        if conn.execute("PRAGMA user_version").fetchone() == (schema,):
            ready = conn.execute("SELECT 1 FROM messages WHERE id = 'demo-msg-phishing'").fetchone()
            if ready:
                break
        if time.monotonic() >= deadline:
            raise AssertionError(f"Waft {version} did not open a ready schema {schema} demo mailbox")
        time.sleep(0.5)

    assert conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
    accounts = conn.execute("SELECT id, email FROM accounts ORDER BY id").fetchall()
    assert [account for account, _ in accounts] == ["demo-waftmail"]
    if before:
        draft = conn.execute("SELECT id FROM messages WHERE is_draft=1 ORDER BY id LIMIT 1").fetchone()
        assert draft
        request = {
            "accountId": accounts[0][0],
            "draftId": draft[0],
            "to": ["reader@example.invalid"],
            "cc": [],
            "bcc": [],
            "subject": marker,
            "htmlBody": f"<p>{marker}</p>",
            "textBody": marker,
            "attachments": [],
        }
        with conn:
            conn.execute("UPDATE messages SET subject=? WHERE id=?", (marker, draft[0]))
            conn.execute("UPDATE message_bodies SET html=?, text=? WHERE message_id=?",
                         (request["htmlBody"], request["textBody"], draft[0]))
            conn.execute("INSERT INTO draft_payloads(message_id, request, state) VALUES (?, ?, 'draft')",
                         (draft[0], json.dumps(request)))

    messages = conn.execute("SELECT id, subject FROM messages ORDER BY id").fetchall()
    bodies = conn.execute("SELECT message_id, html, text FROM message_bodies ORDER BY message_id").fetchall()
    drafts = conn.execute("SELECT message_id, request, state FROM draft_payloads ORDER BY message_id").fetchall()
    assert len(messages) >= 5 and len(bodies) >= 5
    assert any("849201" in text for _, _, text in bodies)
    draft_id, draft_request, state = next(row for row in drafts if json.loads(row[1])["subject"] == marker)
    assert state == "draft" and json.loads(draft_request)["textBody"] == marker
    assert (draft_id, marker) in messages
    assert any(body_id == draft_id and body_text == marker for body_id, _, body_text in bodies)

    digest = hashlib.sha256(json.dumps([accounts, messages, bodies, drafts], ensure_ascii=False).encode()).hexdigest()
    if before:
        snapshot_path.write_text(digest)
    else:
        assert snapshot_path.read_text() == digest, "Upgrade changed existing demo mail, bodies or drafts"
        assert conn.execute("SELECT count(*) FROM threads WHERE is_sent=1 AND last_sent_date IS NOT NULL").fetchone()[0] > 0
    print(f"Waft {version}, schema {schema}: {len(accounts)} synthetic account, {len(messages)} mails, "
          f"{len(bodies)} cached bodies, {len(drafts)} saved drafts. Data integrity passed.")
