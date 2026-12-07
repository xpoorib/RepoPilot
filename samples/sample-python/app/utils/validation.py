"""Payload validation helpers (hand-rolled, no third-party dependency)."""


def validate_user_payload(payload: dict) -> dict:
    errors = []
    if not isinstance(payload.get("email"), str) or "@" not in payload.get("email", ""):
        errors.append({"field": "email", "message": "must be a valid email"})
    if len(str(payload.get("name", ""))) < 2:
        errors.append({"field": "name", "message": "must be at least 2 characters"})
    if errors:
        return {"ok": False, "errors": errors}
    return {"ok": True, "value": {"email": payload["email"], "name": payload["name"]}}


def validate_item_payload(payload: dict) -> dict:
    errors = []
    sku = payload.get("sku")
    price = payload.get("price")
    if not isinstance(sku, str) or not sku:
        errors.append({"field": "sku", "message": "required"})
    if not isinstance(price, (int, float)) or price < 0:
        errors.append({"field": "price", "message": "must be a non-negative number"})
    if errors:
        return {"ok": False, "errors": errors}
    return {"ok": True, "value": {"sku": sku, "price": float(price)}}
