"""Item endpoints."""
from app.services.item_service import ItemService
from app.utils.validation import validate_item_payload

router = {"prefix": "/items", "tags": ["items"]}


def list_items(min_price: float = 0.0):
    service = ItemService()
    return [item.to_dict() for item in service.list(min_price=min_price)]


def create_item(payload: dict):
    result = validate_item_payload(payload)
    if not result["ok"]:
        return {"status": 422, "errors": result["errors"]}
    service = ItemService()
    item = service.create(result["value"])
    return {"status": 201, "data": item.to_dict()}
