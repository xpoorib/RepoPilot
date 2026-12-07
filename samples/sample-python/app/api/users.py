"""User endpoints."""
from app.services.user_service import UserService
from app.utils.validation import validate_user_payload

router = {"prefix": "/users", "tags": ["users"]}


def list_users():
    service = UserService()
    return [user.to_dict() for user in service.list()]


def create_user(payload: dict):
    result = validate_user_payload(payload)
    if not result["ok"]:
        return {"status": 422, "errors": result["errors"]}
    service = UserService()
    user = service.create(result["value"])
    return {"status": 201, "data": user.to_dict()}


def get_user(user_id: int):
    service = UserService()
    user = service.find(user_id)
    if user is None:
        return {"status": 404, "error": "not_found"}
    return {"status": 200, "data": user.to_dict()}
