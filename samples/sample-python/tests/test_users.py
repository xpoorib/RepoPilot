"""Tests for user endpoints."""
from app.api.users import create_user, list_users


def test_create_user_rejects_bad_email():
    response = create_user({"email": "nope", "name": "Ada"})
    assert response["status"] == 422


def test_create_user_accepts_valid_payload():
    response = create_user({"email": "ada@example.com", "name": "Ada"})
    assert response["status"] == 201


def test_list_users_returns_list():
    assert isinstance(list_users(), list)
