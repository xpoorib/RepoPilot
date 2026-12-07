"""User model."""


class User:
    def __init__(self, id: int, email: str, name: str):
        self.id = id
        self.email = email
        self.name = name

    def to_dict(self) -> dict:
        return {"id": self.id, "email": self.email, "name": self.name}
