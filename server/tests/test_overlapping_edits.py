from uuid import UUID

import pytest
from sqlalchemy import event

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


@pytest.mark.parametrize("delete_first", [True, False])
def test_edit_and_delete(headers, original, monkeypatch, delete_first):
    path = f"{PATH}/{original['id']}"
    update = main.update_expense
    changes = {"amount": 100, "merchant": "B"}

    def remove(session):
        assert client.delete(path, headers=headers).status_code == 204

    def edit(db, *args):
        if delete_first:
            remove(db)
        else:
            event.listen(db, "after_commit", remove, once=True)
        return update(db, *args)

    monkeypatch.setattr(main, "update_expense", edit)
    response = client.patch(path, headers=headers, json=changes)
    if delete_first:
        assert response.status_code == 404
        assert response.json() == {"error": {
            "code": "not_found", "message": "Catatan tidak ditemukan.",
        }}
    else:
        assert response.status_code == 200
        assert response.json() == {**original, **changes}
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
