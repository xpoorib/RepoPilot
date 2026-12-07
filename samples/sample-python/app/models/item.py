"""Item model."""


class Item:
    def __init__(self, id: int, sku: str, price: float):
        self.id = id
        self.sku = sku
        self.price = price

    def to_dict(self) -> dict:
        return {"id": self.id, "sku": self.sku, "price": self.price}
