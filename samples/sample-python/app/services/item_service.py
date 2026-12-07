"""Item use-cases."""
from app.models.item import Item
from app.models.store import InMemoryStore
from app.services.audit import record_event


class ItemService:
    """Coordinates item persistence and auditing."""

    def __init__(self):
        self.store = InMemoryStore("items")

    def list(self, min_price: float = 0.0):
        return [item for item in self.store.all() if item.price >= min_price]

    def create(self, data: dict):
        item = Item(id=self.store.next_id(), sku=data["sku"], price=data["price"])
        self.store.save(item)
        record_event("item.created", {"id": item.id})
        return item
