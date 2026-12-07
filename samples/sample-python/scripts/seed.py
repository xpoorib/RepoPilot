#!/usr/bin/env python3
"""Seed the sample application with demo data."""
from app.api.items import create_item
from app.api.users import create_user


def main():
    create_user({"email": "demo@example.com", "name": "Demo"})
    create_item({"sku": "sku-001", "price": 9.99})


if __name__ == "__main__":
    main()
