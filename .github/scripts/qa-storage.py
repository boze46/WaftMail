import hashlib, json, os, sqlite3, sys
from pathlib import Path
mode, db = sys.argv[1:3]
with sqlite3.connect(Path(db).resolve().as_uri() + "?mode=rw", uri=True,timeout=15) as conn:
    assert conn.execute("pragma integrity_check").fetchone() == ("ok",)
    assert conn.execute("pragma user_version").fetchone() == (11,)
    accounts = conn.execute("select id,email from accounts order by id").fetchall()
    assert accounts and accounts[0][0] == "demo-waftmail"
    marker = "Waft 0.2.14 upgrade acceptance"
    contact = ("upgrade-fixture@example.test", "Upgrade fixture")
    if mode == "windows":
        row = conn.execute("select m.id,b.text,d.state,d.request from messages m join message_bodies b on b.message_id=m.id join draft_payloads d on d.message_id=m.id where m.is_draft=1 and m.subject=?", (marker,)).fetchone()
        assert row and row[1] == marker and row[2]=="draft" and json.loads(row[3])["subject"] == marker
    else:
        if mode == "before":
            draft = conn.execute("select id from messages where is_draft=1 order by id limit 1").fetchone()
            assert draft
            conn.execute("update messages set subject=? where id=?", (marker, draft[0]))
            conn.execute("insert into address_book (email, name) values (?, ?)", contact)
            conn.commit()
        else:
            assert conn.execute("select count(*) from messages where is_draft=1 and subject=?", (marker,)).fetchone() == (1,)
    records = conn.execute("select id,subject from messages order by id").fetchall()
    bodies = conn.execute("select message_id,html,text from message_bodies order by message_id").fetchall()
    contacts = conn.execute("select email,name from address_book order by email").fetchall()
    assert len(records) >= 5 and len(bodies) >= 5 and any("849201" in text for _,_,text in bodies)
    assert contacts == [contact]
    snapshot = hashlib.sha256(json.dumps([accounts, records, bodies, contacts], ensure_ascii=False).encode()).hexdigest()
    proof = Path(os.environ["RUNNER_TEMP"]) / "waft-snapshot-0214"
    if mode == "before":
        proof.write_text(snapshot)
    elif mode == "after":
        assert proof.read_text() == snapshot
    print(f"Validated {len(accounts)} synthetic mailbox, {len(records)} messages, {len(bodies)} cached bodies, draft and address book ({mode}).")
