"""Compare an isolated installed mailbox before and after the schema 12 → 13 upgrade."""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

mode, database, snapshot_path = sys.argv[1:]
database = Path(database).resolve()
snapshot_path = Path(snapshot_path)
assert mode in ("before", "after")

with sqlite3.connect(database.as_uri() + "?mode=rw", uri=True, timeout=15) as conn:
    assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    assert conn.execute("PRAGMA user_version").fetchone() == (12 if mode == "before" else 13,)
    assert conn.execute("SELECT id FROM accounts ORDER BY id").fetchall() == [("demo-waftmail",)]
    if mode == "before":
        draft = conn.execute("SELECT id FROM messages WHERE is_draft=1 ORDER BY id LIMIT 1").fetchone()
        assert draft
        conn.execute("UPDATE messages SET subject='Waft upgrade QA draft' WHERE id=?", draft)
        conn.execute("INSERT INTO address_book (email, name) VALUES ('upgrade@example.test', 'Upgrade fixture')")
        message = conn.execute("SELECT id FROM messages WHERE in_inbox=1 AND is_draft=0 LIMIT 1").fetchone()
        assert message
        conn.execute("INSERT INTO mail_todo_scans (message_id) VALUES (?)", message)
        conn.execute(
            "INSERT INTO mail_todos (id, message_id, title, completed) VALUES ('qa-todo', ?, 'Review the upgrade', 1)",
            message,
        )
        conn.commit()
    else:
        assert conn.execute(
            "SELECT name FROM pragma_table_info('folders') WHERE name='display_path_json'"
        ).fetchone() == ("display_path_json",)

    assert conn.execute("SELECT count(*) FROM messages").fetchone()[0] >= 6
    assert conn.execute("SELECT count(*) FROM message_bodies").fetchone()[0] >= 5
    snapshot = [
        conn.execute(query).fetchall()
        for query in (
            "SELECT id, email, display_name FROM accounts ORDER BY id",
            "SELECT id, account_id, remote_name FROM folders ORDER BY id",
            "SELECT id, account_id, subject, is_draft FROM messages ORDER BY id",
            "SELECT message_id, html, text FROM message_bodies ORDER BY message_id",
            "SELECT email, name FROM address_book ORDER BY email",
            "SELECT id, message_id, title, completed FROM mail_todos ORDER BY id",
        )
    ]
    digest = hashlib.sha256(json.dumps(snapshot, ensure_ascii=False).encode()).hexdigest()
    if mode == "before":
        snapshot_path.write_text(digest)
    else:
        assert snapshot_path.read_text() == digest, "The installed upgrade changed the saved fixture."
    print(f"Installed database {mode}: schema, accounts, folders, inbox, draft, cache, contacts and to-do verified.")
