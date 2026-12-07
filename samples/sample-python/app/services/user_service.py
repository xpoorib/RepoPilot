"""User use-cases."""
from app.models.user import User
from app.models.store import InMemoryStore
from app.services.audit import record_event


class UserService:
    """Coordinates user persistence and auditing."""

    def __init__(self):
        self.store = InMemoryStore("users")

    def list(self):
        return self.store.all()

    def find(self, user_id: int):
        return self.store.get(user_id)

    def create(self, data: dict):
        user = User(id=self.store.next_id(), email=data["email"], name=data["name"])
        self.store.save(user)
        record_event("user.created", {"id": user.id})
        return user
