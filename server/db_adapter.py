import json
import sqlite3
from typing import Any, Dict, Iterator, Optional, Union

class SQLiteDict:
    """A dictionary-like interface for SQLite to mimic replit.database."""
    def __init__(self, db_path: str = "local_db.sqlite"):
        self.db_path = db_path
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._create_table()

    def _create_table(self):
        with self._conn:
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS kv_store (key TEXT PRIMARY KEY, value TEXT)"
            )

    def __getitem__(self, key: str) -> Any:
        cursor = self._conn.execute("SELECT value FROM kv_store WHERE key = ?", (key,))
        row = cursor.fetchone()
        if row is None:
            raise KeyError(key)
        return json.loads(row[0])

    def __setitem__(self, key: str, value: Any):
        val_str = json.dumps(value)
        with self._conn:
            self._conn.execute(
                "INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)",
                (key, val_str)
            )

    def __delitem__(self, key: str):
        with self._conn:
            cursor = self._conn.execute("DELETE FROM kv_store WHERE key = ?", (key,))
            if cursor.rowcount == 0:
                raise KeyError(key)

    def __contains__(self, key: str) -> bool:
        cursor = self._conn.execute("SELECT 1 FROM kv_store WHERE key = ?", (key,))
        return cursor.fetchone() is not None

    def get(self, key: str, default: Any = None) -> Any:
        try:
            return self[key]
        except KeyError:
            return default

    def keys(self) -> Iterator[str]:
        cursor = self._conn.execute("SELECT key FROM kv_store")
        return (row[0] for row in cursor.fetchall())

    def prefix(self, prefix: str) -> Iterator[str]:
        """Mimics replit-db's prefix search."""
        cursor = self._conn.execute(
            "SELECT key FROM kv_store WHERE key LIKE ?", (f"{prefix}%",)
        )
        return (row[0] for row in cursor.fetchall())

    def __iter__(self) -> Iterator[str]:
        return self.keys()

    def __len__(self) -> int:
        cursor = self._conn.execute("SELECT COUNT(*) FROM kv_store")
        return cursor.fetchone()[0]

# Singleton instance
db = SQLiteDict()
