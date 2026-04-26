import os
import sys

# Add the server directory to sys.path to import modules
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from server.db_adapter import db

def test_db():
    print("Testing DB Adapter...")
    db["test_key"] = {"a": 1, "b": 2}
    assert db["test_key"] == {"a": 1, "b": 2}
    assert "test_key" in db
    
    db["test_key_2"] = "hello"
    assert db.get("test_key_2") == "hello"
    
    keys = list(db.keys())
    print(f"Keys: {keys}")
    assert "test_key" in keys
    assert "test_key_2" in keys
    
    prefixes = list(db.prefix("test_"))
    print(f"Prefixes: {prefixes}")
    assert len(prefixes) >= 2
    
    del db["test_key"]
    assert "test_key" not in db
    
    print("DB Adapter test passed!")

if __name__ == "__main__":
    test_db()
