from uuid import UUID

import pytest

import main
from models import Expense
from test_expenses import PATH, client, headers, listed, login, save


@pytest.fixture
def original(headers):
    return save(headers, amount=100, merchant="A").json()


@pytest.mark.parametrize("first, last", [
    ({"amount": 200, "merchant": "C"}, {"amount": 100, "merchant": "B"}),
    ({"amount": 100, "merchant": "B"}, {"amount": 200, "merchant": "C"}),
    ({"amount": 200, "merchant": "A"}, {"amount": 100, "merchant": "B"}),
    ({"amount": 100, "merchant": "B"}, {"amount": 200, "merchant": "A"}),
    ({"amount": 200}, {"merchant": "B"}),
    ({"merchant": "B"}, {"amount": 200}),
])
def test_overlapping_edits(headers, original, monkeypatch, first, last):
    path = f"{PATH}/{original['id']}"
    update = main.update_expense

    def finish_other_edit(*args):
        monkeypatch.setattr(main, "update_expense", update)
        other = client.patch(path, headers=headers, json=first)
        assert other.status_code == 200
        assert other.json() == {**original, **first}
        return update(*args)

    monkeypatch.setattr(main, "update_expense", finish_other_edit)
    response = client.patch(path, headers=headers, json=last)
    expected = {**original, **first, **last}
    assert response.status_code == 200
    assert listed(headers) == {"expenses": [expected]}
    assert response.json() == expected


def test_delete_before_update(headers, original, monkeypatch):
    path = f"{PATH}/{original['id']}"
    update = main.update_expense

    def delete_first(*args):
        assert client.delete(path, headers=headers).status_code == 204
        return update(*args)

    monkeypatch.setattr(main, "update_expense", delete_first)
    response = client.patch(path, headers=headers, json={"amount": 100, "merchant": "B"})
    assert response.status_code == 404
    assert response.json() == {"error": {
        "code": "not_found", "message": "Catatan tidak ditemukan.",
    }}
    assert listed(headers) == {"expenses": []}


def test_update_checks_owner_even_without_lookup(db, headers, original, monkeypatch):
    other = login(db, "user-b")
    expense = db.get(Expense, UUID(original["id"]))
    db.expunge(expense)
    monkeypatch.setitem(main.app.dependency_overrides, main.get_expense, lambda: expense)
    response = client.patch(
        f"{PATH}/{original['id']}", headers=other, json={"amount": 200},
    )
    assert response.status_code == 404
    assert listed(headers) == {"expenses": [original]}
