def test_tables_exist(conn):
    rows = conn.execute(
        "select table_name from information_schema.tables where table_schema = 'public'"
    ).fetchall()
    names = {row[0] for row in rows}
    assert {"companies", "postings", "fetch_runs"} <= names
