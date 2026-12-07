"""Tests for validation helpers."""
from app.utils.validation import validate_item_payload


def test_negative_price_rejected():
    result = validate_item_payload({"sku": "sku-1", "price": -5})
    assert result["ok"] is False


def test_valid_item_accepted():
    result = validate_item_payload({"sku": "sku-1", "price": 5})
    assert result["ok"] is True
