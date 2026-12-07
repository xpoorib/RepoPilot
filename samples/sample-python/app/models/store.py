"""Generic in-memory store."""
from typing import Any, Dict, List


class InMemoryStore:
    def __init__(self, name: str):
        self.name = name
        self._rows: Dict[int, Any] = {}
        self._counter = 1

    def all(self) -> List[Any]:
        return list(self._rows.values())

    def get(self, row_id: int):
        return self._rows.get(row_id)

    def next_id(self) -> int:
        value = self._counter
        self._counter += 1
        return value

    def save(self, row: Any) -> Any:
        self._rows[row.id] = row
        return row
