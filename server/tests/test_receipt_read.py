import json
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from random import Random
from time import process_time
from uuid import uuid4

import pytest
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import func, select

import main
from auth import create_session, get_or_create_user
from database import Base
from models import LoginSession, utc_now
from receipt_reader import read_receipt

PATH = "/v1/receipts/read"
PAID = "Pembayaran QRIS Berhasil\nKedai Biru\n"
BODY = {"text": PAID + "27 Des 2026\nTotal Rp25.000", "today": "2026-12-28"}
CLEAR = {"is_clear": True, "amount": 25000, "merchant": "Kedai Biru", "spent_on": "2026-12-27"}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(main, "read_limit", main.ReadLimit())
    with TestClient(main.app, client=("192.0.2.1", 5000)) as client:
        yield client


def read(client, text):
    response = client.post(PATH, json={**BODY, "text": text})
    assert response.status_code == 200
    result = response.json()
    assert result["is_clear"] is False
    return result["amount"], result["merchant"], result["spent_on"]


def test_ignores_authorization_and_extra_fields(client, db):
    session = create_session(db, get_or_create_user(db, "example"))
    db.scalar(select(LoginSession)).expires_at = utc_now() - timedelta(days=1)
    db.commit()
    for headers in ({}, {"Authorization": "broken"}, {"Authorization": "Bearer " + session["token"]}):
        response = client.post(PATH, headers=headers, json={
            **BODY, "request_id": "ignored", "allow_duplicate": 1, "extra": [{"x": 1}, {"x": 2}],
        })
        assert response.status_code == 200
        assert response.json() == CLEAR


def test_validation_and_limits(client):
    for body, fields in [
        ({}, {"text", "today"}), ({"today": BODY["today"]}, {"text"}),
        ({"text": "a"}, {"today"}), ({"text": 1, "today": 1}, {"text", "today"}),
        ({**BODY, "today": "2026-02-29"}, {"today"}), ({**BODY, "today": "20261228"}, {"today"}),
        ({**BODY, "text": " \t\u2003"}, {"text"}), ({**BODY, "text": "x" * 10001}, {"text"}),
    ]:
        response = client.post(PATH, json=body)
        assert response.status_code == 422
        assert set(response.json()["error"]["fields"]) == fields

    prefix = json.dumps(BODY).encode()[:-1]
    for extra in [b'"text":"x"', b'"x":{"a":1,"a":2}', b'"x":NaN', b'"x":[Infinity]',
                  br'"x":"\ud800"', b'"x":"\xff"']:
        response = client.post(PATH, content=prefix + b"," + extra + b"}")
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "validation_error"

    raw = json.dumps({**BODY, "text": "😀" * 10000}).ljust(128 * 1024)
    assert client.post(PATH, content=raw).status_code == 200
    assert client.post(PATH, content=raw + " ").status_code == 422


@pytest.mark.parametrize("text, amount, shop, day", [
    (BODY["text"] + "\nTotal Rp30.000", None, "Kedai Biru", "2026-12-27"),
    ("Pembayaran QRIS Berhasil\nMerchant: Kedai Biru\n27 Des 2026\nTotal Rp1\nTotal Rp2",
     None, "Kedai Biru", "2026-12-27"),
    (PAID + "Total Rp0", None, "Kedai Biru", None),
    (PAID + "Total Rp1.000.000.001", None, "Kedai Biru", None),
    (PAID + "Nominal Rp20.000\nTotal Rp25.000", None, "Kedai Biru", None),
    (PAID + "Subtotal 20.000\nBiaya 1.000\nTotal 25.000", None, "Kedai Biru", None),
    (PAID + "Total 25.000\nTunai 30.000", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nNo. Ref Rp10.000", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nCatatan Rp2.000", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nKode unik 123", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nBaris asing", 25000, "Kedai Biru", None),
    (BODY["text"] + "\nMerchant: Toko Hijau", 25000, None, None),
    ("Transfer berhasil\nPenerima: Rani\nTotal Rp25.000", 25000, None, None),
    (BODY["text"] + "\nTanggal transaksi 26 Des 2026", 25000, "Kedai Biru", None),
    (BODY["text"] + "\nTanggal 31 Nov 2026", 25000, "Kedai Biru", None),
    (BODY["text"] + "\n31/11/2026", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nExp|date\n2026-10-31", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\n30 Des 2026", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nTanggal cetak 27 Des 2026", 25000, "Kedai Biru", None),
    (PAID + "Ref\x00erensi\nNominal\nSaldo\n10000\nRp25.000\nRp10.000", None, "Kedai Biru", None),
    (PAID + "Ref\x00erensi\n28-Des-26\nTotal Rp25.000", 25000, "Kedai Biru", None),
    ("?", None, None, None),
])
def test_only_reliable_fields(client, text, amount, shop, day):
    response = client.post(PATH, json={**BODY, "text": text})
    assert response.status_code == 200
    assert response.json() == {
        "is_clear": False, "amount": amount, "merchant": shop, "spent_on": day,
    }


def test_read_matches_save(client, db):
    session = create_session(db, get_or_create_user(db, "example"))
    headers = {"Authorization": "Bearer " + session["token"]}
    random = Random(36)
    texts = ["Pembayaran QRIS Berhasil\nTotal Rp1", PAID + "Total Rp1.000.000.000\n29 Des 2026"]
    for _ in range(40):
        total = random.randint(1, 1000000000)
        extra = random.choice(["", "\nTotal Rp500", "\n30 Des 2026", "\nBiaya admin Rp0"])
        texts.append(PAID + f"Total Rp{total}" + extra)
    for text in texts:
        body = {**BODY, "text": text}
        read = client.post(PATH, json=body)
        save = client.post("/v1/receipts", headers=headers, json={
            **body, "request_id": str(uuid4()), "allow_duplicate": True,
        })
        assert read.status_code == 200
        assert save.status_code in (201, 422)
        result = read.json()
        assert result.pop("is_clear") is (save.status_code == 201)
        if save.status_code == 201:
            assert result == {key: save.json()[key] for key in ("amount", "merchant", "spent_on")}
        else:
            assert save.json()["error"]["code"] == "amount_not_found"


def test_no_storage_or_leaks(client, db, caplog, monkeypatch):
    def counts():
        return {table.name: db.scalar(select(func.count()).select_from(table))
                for table in Base.metadata.sorted_tables}

    def fail_read(text, **kwargs):
        raise RuntimeError(text)

    before = counts()
    caplog.set_level(logging.DEBUG)
    marker = "PRIVATE-READ-MARKER"
    body = {**BODY, "text": BODY["text"] + "\nNo. Ref " + marker}
    ok = client.post(PATH, json=body)
    unclear = client.post(PATH, json={**BODY, "text": marker})
    invalid = client.post(PATH, json={**body, "today": None})
    broken = client.post(PATH, content='{"text":"' + marker + '",')
    monkeypatch.setattr("expenses.read_receipt", fail_read)
    failed = client.post(PATH, json=body)
    assert ok.json() == CLEAR
    assert unclear.status_code == 200
    assert invalid.status_code == broken.status_code == 422
    assert failed.status_code == 500
    assert failed.json()["error"]["code"] == "server_error"
    assert counts() == before
    assert marker not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    for response in (ok, unclear, invalid, broken, failed):
        assert marker not in response.text


def test_rolling_limit_before_body(client, monkeypatch):
    now = 0
    monkeypatch.setattr(main, "read_limit", main.ReadLimit(clock=lambda: now))
    assert client.post(PATH, content="{").status_code == 422
    now = 10
    for i in range(59):
        headers = {"X-Forwarded-For": f"192.0.2.{i}"}
        assert client.post(PATH, json=BODY, headers=headers).status_code == 200

    with monkeypatch.context() as patch:
        patch.setattr(Request, "body", lambda self: pytest.fail("read a blocked body"))
        blocked = client.post(PATH, content="x" * 150000)
    assert blocked.status_code == 429
    assert blocked.headers["Retry-After"] == "50"
    assert blocked.json() == {"error": {
        "code": "too_many_requests", "message": "Terlalu banyak permintaan. Coba lagi sebentar lagi, ya.",
    }}
    other = TestClient(main.app, client=("192.0.2.2", 5000))
    assert other.post(PATH, json=BODY).status_code == 200
    assert client.get(PATH).status_code == 405
    assert client.post("/v1/receipts", json=BODY).status_code == 401
    assert client.get("/health").status_code == 200
    now = 59.9
    assert client.post(PATH, json=BODY).headers["Retry-After"] == "1"
    now = 60
    assert client.post(PATH, json=BODY).status_code == 200
    assert client.post(PATH, json=BODY).headers["Retry-After"] == "10"


def test_parallel_requests_and_bounded_memory():
    now = 0
    limit = main.ReadLimit(clock=lambda: now, max_clients=2)
    with ThreadPoolExecutor(max_workers=12) as pool:
        waits = list(pool.map(limit.retry_after, ["192.0.2.1"] * 100))
    assert waits.count(0) == 60
    assert waits.count(60) == 40
    now = 10
    assert limit.retry_after("192.0.2.2") == 0
    for i in range(3, 250):
        assert limit.retry_after(f"192.0.2.{i}") == 50
    assert limit.retry_after("192.0.2.1") == 50
    assert limit.retry_after("192.0.2.2") == 0
    now = 60
    assert limit.retry_after("192.0.2.3") == 0


@pytest.mark.parametrize("text, amount, shop, day", [
    # Finding 1: conflicting amounts in unrecognized rows
    (PAID + "Total Rp25.000\nDibayarkan: 20.000 (QRIS)", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nTagihan akhir 20.000,-", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nDibayarkan: 20000 (QRIS)", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nTagihan akhir (15.000)", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nBayar 15000 rupiah", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nBiaya tambahan 2.500,-", None, "Kedai Biru", None),
    # Finding 2: bare phone or reference number as amount
    ("Pembayaran QRIS Berhasil\nTotal\n0812345678\nCatatan", None, None, None),
    ("Pembayaran QRIS Berhasil\nKedai 99\nTotal\n0215551234\nCatatan", None, "Kedai 99", None),
    ("Pembayaran QRIS Berhasil\nKedai 99\nTotal\n0000123456\nCatatan", None, "Kedai 99", None),
    ("Pembayaran QRIS Berhasil\nKedai 99\nTotal\n99887766\nCatatan", None, "Kedai 99", None),
    ("Pembayaran QRIS Berhasil\nKedai 99\nTotal 0812345678\nBaris asing", None, "Kedai 99", None),
    # Finding 3: status or refund words, including OCR spacing
    (PAID + "Total Rp25.000\nStatus: Refunded", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nStatus: Reversed", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nR E F U N D", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nG A G A L", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nB A T A L", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nP E N D I N G", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nR.E.F.U.N.D", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nStatus: Chargeback", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nStatus: Voided", None, "Kedai Biru", None),
    # Finding 4: date under or next to uncertain or unknown heading
    (PAID + "Total Rp25.000\nTanggal jatuh tempo tagihan\n25 Des 2026", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nTanggal lahir pelanggan\n25 Des 2026", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nBatas pemakaian voucher\n25 Des 2026", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nDue date\n25 Des 2026", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nTanggal jatuh tempo: 25 Des 2026", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nCatatan: jatuh tempo\n25 Des 2026", 25000, "Kedai Biru", None),
    # Finding 5: status or unavailability text as merchant
    ("Pembayaran QRIS Berhasil\nMerchant\nGAGAL\nTotal Rp25.000", None, None, None),
    ("Pembayaran QRIS Berhasil\nMerchant: Tidak tersedia\nTotal Rp25.000", None, None, None),
    ("Pembayaran QRIS Berhasil\nMerchant\nG A G A L\nTotal Rp25.000\nBaris asing", None, None, None),
    ("Pembayaran QRIS Berhasil\nMerchant: Not available\nTotal Rp25.000", None, None, None),
    ("Pembayaran QRIS Berhasil\nMerchant\nPending\nTotal Rp25.000", None, None, None),
    ("Pembayaran QRIS Berhasil\nMerchant: Unknown\nTotal Rp25.000\nBaris asing", 25000, None, None),
    ("Pembayaran QRIS Berhasil\nMerchant: Kosong\nTotal Rp25.000\nBaris asing", 25000, None, None),
    ("Pembayaran QRIS Berhasil\nMerchant: Refunded\nTotal Rp25.000\nBaris asing", None, None, None),
    # A number in the shop or a balance row affects only the amount.
    (PAID + "Total Rp25.000\nSaldo Rp150.000\nCashback Rp2.000\nCatatan: meja 5", None, "Kedai Biru", None),
    ("Pembayaran QRIS Berhasil\nKedai 99\nTotal Rp812.345.678\nBaris asing", None, "Kedai 99", None),
    ("Pembayaran QRIS Berhasil\nKedai 99\nTotal 25.000\nBaris asing", None, "Kedai 99", None),
    ("Pembayaran QRIS Berhasil\nKedai 99\nTotal 25000\nBaris asing", None, "Kedai 99", None),
    (PAID + "Total Rp25.000\nBaris asing\nJika pembayaran gagal, hubungi kami", 25000, "Kedai Biru", None),
    ("Pembayaran QRIS Berhasil\nKedai 99\nTanggal transaksi: 27 Des 2026\nTotal Rp25.000\nCatatan: bungkus",
     None, "Kedai 99", "2026-12-27"),
    ("Pembayaran QRIS Berhasil\nKedai 99\nCatatan: bungkus\nTanggal transaksi: 27 Des 2026\nTotal Rp25.000",
     None, "Kedai 99", "2026-12-27"),
    ("Pembayaran QRIS Berhasil\nMerchant: Kedai 99\nTotal Rp25.000\nBaris asing", None, "Kedai 99", None),
])
def test_unclear_review_rules(client, text, amount, shop, day):
    response = client.post(PATH, json={**BODY, "text": text})
    assert response.status_code == 200
    assert response.json() == {
        "is_clear": False, "amount": amount, "merchant": shop, "spent_on": day,
    }


@pytest.mark.parametrize("line", [
    "Status: Direfund", "Status: Dicancel", "Status: Dana kembali", "Status: Timed out", "Status: Proses",
    "Status: Ditahan", "Status: Terjadwal", "Pesanan diretur", "Transaksi divoid",
    "Bukan bukti pembayaran yang sah",
    # The same classes in other words
    "Status transaksi: Sedang dicek", "- Status: Antre", "Payment status: On review", "Status\nMenyusul",
    "S T A T U S : P R O S E S", "Transaksi direject", "Pesanan tercancel", "Pembayaran di-reverse",
    "Pesanan direturn", "Pembayaran tertolak", "D I R E F U N D", "Dana Anda kembali", "Payment timed-out",
    "Ini bukan merupakan bukti pembayaran", "T O P U P", "B E R H A S I L\nR E F U N D", "R E F\nU N D",
    "Info: dana sudah kembali ke Anda", "Transaksi divoid Kedai Biru",
    "TRANSACTION FAIL", "FAIL", "Payment: Fail", "Transaksi FAIL.", "QRIS - fail", "Result (FAIL)",
    "Payment\nFail", "F A I L", "F.A.I.L", "F-A-I-L", "Keterangan: fail", "Card payment FAIL!",
])
def test_review_unpaid_receipt_has_no_amount(client, line):
    assert read(client, PAID + "Total Rp25.000\n" + line) == (None, "Kedai Biru", None)


@pytest.mark.parametrize("line", [
    "Status: Berhasil\nBaris asing", "- Status: Berhasil", "Status\nBerhasil", "Status pembayaran\nLunas",
    "Tolak Angin cair", "Mitra Dana\n- Kembali lagi ya", "Jl. Batalyon", "Cek status di aplikasi",
    "Failover aktif", "No. Ref: FAIL123\nSalinan pelanggan",
])
def test_review_paid_receipt_keeps_amount(client, line):
    assert read(client, PAID + "Total Rp25.000\n" + line)[0] == 25000


@pytest.mark.parametrize("shop, amount", [
    ("Gagal diproses", None), ("Sedang diproses", None), ("Menunggu verifikasi", None),
    ("Dibatalkan sistem", None), ("Tidak ada data", None), ("Tidak terdeteksi", None),
    ("Tidak terbaca", None), ("Nihil", 25000), ("Sudah direfund", None), ("Belum terdaftar", None),
    ("Tanpa merchant", 25000), ("Tak dikenal", 25000), ("No name", 25000), ("Data tidak valid", None),
    ("Toko tidak ditemukan", None), ("Tak ada toko", 25000), ("Toko tanpa nama", 25000), ("(Tak terbaca)", 25000),
    ("Data kosong", 25000), ("Sedang dimuat", 25000),
    ("Fail", 25000), ("FAIL", 25000), ("F A I L", 25000), ("F.A.I.L", 25000), ("(Fail)", 25000),
])
def test_review_status_is_not_a_shop(client, shop, amount):
    text = f"Pembayaran QRIS Berhasil\nMerchant: {shop}\nTotal Rp25.000\nBaris asing"
    assert read(client, text) == (amount, None, None)


def test_review_fail_in_shop_and_separate_status(client):
    text = "Pembayaran QRIS Berhasil\nMerchant: Fail\nTotal Rp25.000\nSalinan pelanggan"
    assert read(client, text) == (25000, None, None)
    assert read(client, text + "\nFail") == (None, None, None)


@pytest.mark.parametrize("shop", [
    "Kedai Kosong", "A B C Mart", "A B C", "J.C.O", "M R D I Y", "Kedai 99", "Toko Baju Reject", "Kafe Error",
    "N.O.T Coffee", "Notaris Jaya", "Nova Store", "Takoyaki Kampus", "Tanpa Batas Coffee",
])
def test_review_keeps_shop(client, shop):
    text = f"Pembayaran QRIS Berhasil\nMerchant: {shop}\nTotal Rp25.000\nBaris asing"
    amount = None if shop == "Kedai 99" else 25000
    assert read(client, text) == (amount, shop, None)
    if shop in ("Toko Baju Reject", "Kafe Error", "N.O.T Coffee"):
        assert read(client, text.replace("Merchant: ", "")) == (25000, shop, None)


@pytest.mark.parametrize("line", [
    "ES TEH INDONESIA KAMPUS", "WARNET & PRINT CEPAT", "JL. PENDIDIKAN NO 12", "Catatan: bungkus",
    "MASAKAN PADANG SEDERHANA", "TEMPO DOELOE KAMPUS", "PIZZA RIA DELIVERY", "TEA TIME KAMPUS",
    "Sampai jumpa lagi", "Cek kembalian sebelum meninggalkan kasir", "Kode unik 12",
    "Sejak 1998", "Jl. Merdeka No. 2001",
    "Jl. Dago 155 Bandung 40135", "Catatan: tanpa es", "KAMPUS PRINT CENTER", "PIZZA DELIVERY EXPRESS",
    "Ongkir 20.000", "Diskon 10%",
    "PRINT CENTER KAMPUS", "Catatan: ambil di kasir", "Jl. Cetak Baru 12", "Catatan: ambil sendiri",
])
def test_review_drops_date_below_other_text(client, line):
    assert read(client, PAID + line + "\n27 Des 2026\nTotal Rp25.000")[2] is None


@pytest.mark.parametrize("line, amount", [
    ("Kode booking: ABC123", 50000), ("Booking code: ABC123", None), ("No. Tiket: ABC123", None),
    ("Kode pembayaran berlaku: ABC123", None), ("No. Ref: ABC123", 50000), ("Order ID: ABC123", None),
    ("Terminal ID: 123", 50000),
])
def test_review_drops_show_date_below_id(client, line, amount):
    text = f"Pembayaran berhasil\nMerchant: Bioskop Uji\nTotal Rp50.000\nFilm Langit Uji\n{line}\n29 Des 2026 19:00"
    assert read(client, text) == (amount, "Bioskop Uji", None)


def test_review_keeps_date_below_clock(client):
    assert read(client, PAID + "15:45 WIB\n27 Des 2026\nTotal Rp25.000")[2] == "2026-12-27"


def test_review_keeps_labelled_date_below_reference(client):
    assert read(client, PAID + "No. Ref: AB 12\nTanggal transaksi: 27 Des 2026\nTotal Rp25.000")[2] == "2026-12-27"


@pytest.mark.parametrize("line", [
    "Jatuh tempo tagihan", "Tagihan jatuh tempo", "Due date", "Payment due", "Date of birth", "Pelanggan lahir",
    "Exp", "Expires", "Produk berlaku", "Dicetak pada", "Printed on", "Print date", "Estimated delivery",
    "Delivery date", "Perkiraan tiba", "Info pengiriman", "Nikmati promo", "Promo akhir tahun", "Voucher Anda",
    "Member sejak", "Langganan sampai:", "Catatan:", "Perkiraan tiba\n15:45", "Batas waktu bayar", "Cashback Rp2.000",
    "Dapat digunakan sampai dengan", "Deliver by", "Print time", "Ambil pada", "Siap diambil pada",
    "Periode penagihan", "Ber1aku s.d.", "Diskon s.d. 19:00", "Promo pukul 18:45", "Promo: 14:05 WIB",
    "Masa promosi\n11:20", "Penawaran sampai dengan pukul 22:00", "Berlaku09:15", "Payment due17:30",
    "Print time\n08:35", "Printed at16:00", "Pickup time", "Pick up by\n13:50", "Waktu ambil",
    "Delivery time\n16:15", "Deliver by 18:15", "Delivery\n09:30", "Billing period", "Periode tagihan\n08:15",
    "Siap diambil pukul 16:45", "Waktu cetak ulang\n17:00", "Batas penukaran s.d.\n21:00",
    "Print", "Delivery by\n19:10", "Promo23:00", "Promo sampai dengan\n23:59", "S.d. 20:15 WIB",
    "Print 23:59", "Print at", "Delivery on", "Delivery at", "Promosi\nPukul 12:40",
    "Billing period\nPukul 15:35", "Promo 11:59 PM", "Delivery23:59", "Delivery pukul\n12:00",
    "Cetak 15:00", "Pengambilan", "Siap diambil", "Waktu ambil 13:15", "Ambil pukul\n11:00",
])
def test_review_drops_date_below_another_heading(client, line):
    assert read(client, PAID + line + "\n27 Des 2026\nTotal Rp25.000")[2] is None


@pytest.mark.parametrize("heading", [
    "Masa Berlaku: s/d", "Valid until 23:59", "Promo: Berlaku sampai", "Tanggal cetak",
    "Promo: berlaku sampai", "Estimasi pengiriman", "Batas pemakaian:", "Referensi",
    "Voucher\nBerlaku sampai", "Tanggal lahir", "Waktu pengantaran", "Jatuh tempo:",
    "Promo\n23:59", "Valid until\n20:30 WIB", "Delivery estimate", "Batas transaksi\ns/d",
    "Kode referensi 23:59", "Masa berlaku23:59", "Jatuh tempo23:59",
    "Promosi hingga pukul 12:00", "Masa promosi", "Delivery ETA",
])
def test_review_expiry_is_not_a_transaction(client, heading):
    assert read(client, f"Total dibayar Rp29.700\n{heading}\n31 Okt 2026")[2] is None


def test_review_shop_row_with_heading_or_status_word(client):
    text = "Pembayaran QRIS Berhasil\nKedai Jadwal Kita\n27 Des 2026\nTotal Rp25.000\nBaris asing"
    assert read(client, text) == (25000, "Kedai Jadwal Kita", "2026-12-27")
    assert read(client, text + "\n25•12•2026")[2] is None
    assert read(client, text.replace("Kedai Jadwal Kita", "Kopi susu dibatalkan"))[0] is None


@pytest.mark.parametrize("line", [
    "Es Teh 500ml", "Es Teh 500 ml dingin", "Air 1.500 ml", "Jl. Pendidikan No. 120 Bandung", "Jl. Dago 155",
    "Jl. Dago 155 Bandung 40135", "Catatan: kamar 204 (lantai 2)", "Kamar 204", "Meja: 105", "Room A204",
    "No. Antrian #105 - Loket 2", "Struk #1024 Kasir Budi",
    "Harga satuan Rp12.500\nJumlah 02", "Tunai 25.000\nKembalian 00", "Sisa tagihan 00",
    "Tagihan jatuh tempo 25-12-2026", "Sejak 1998", "Buka 08.00-22.00",
    "Kopi Tepi (WA 0812•0000•0000)", "Meja: 012", "Kopi 250gr",
])
def test_review_unrecognized_number_rows_clear_amount(client, line):
    assert read(client, PAID + "Total Rp25.000\n" + line + "\nBaris asing")[0] is None


@pytest.mark.parametrize("line", [
    "Telp: 021-5551234 (WA)", "Telp (021) 555 1234", "WA +62 812-3456-7890", "Telp 0812.3456.7890 (WA)",
    "NPWP 01.234.567.8-901.000", "No. Ref: AB 1234", "Terminal ID 12345678", "WA 0812•0000•0000",
    "No. Ref: XY 000128", "No. Antrean: 317", "No. Struk: 9102", "Hubungi WA 0812-0000-0101",
    "No. Antrian 105", "Struk 1024",
])
def test_review_harmless_numbers_keep_amount(client, line):
    assert read(client, PAID + "Total Rp25.000\n" + line + "\nBaris asing")[0] == 25000


@pytest.mark.parametrize("line", [
    "Tambahan 15rb", "Dibayarkan 20 ribu", "Tagihan akhir 20k", "Harga paket 20000/porsi", "Tambahan 2,5 jt",
    "Tambahan 15rb-an", "Dibayarkan dua puluh ribu", "Dibayarkan 20000.", "Tambahan 2 porsi 15000",
    "Dibayarkan 15 000 (QRIS)", "Telp 021-5551234 bayar 20000", "Telp 0215551234 2000 lagi",
    "Jl. Dago 120 ongkir 20.000", "Kamar 204 bayar 20.000 lagi", "Struk 20.000 (QRIS)", "Struk 20rb",
    "Es Teh 500ml 5000 (dingin)", "Dibayarkan 62.500.000 (QRIS)", "No. Ref: AB 20.000 (QRIS)",
    "Tambahan 2 porsi 2000 lagi", "Merchant: Kedai 20.000",
    # A second column after a reference, ID or address
    "No. Ref: AB 1234 Dibayarkan 20000", "No. Ref 00123   Pembayaran QRIS 20000",
    "No. Ref: QR123   Total Bayar 27500", "Alamat: Jl. Anggrek   Total Bayar 30000",
    "No. Transaksi: X7 Biaya 1700", "ID Transaksi: 12345678 Total akhir 26700",
    "Merchant ID: K11  Tagihan 27000", "Ref: ZZ 123456  Admin 600", "No. Pesanan: XYZ Ongkir 3500",
    "Nomor booking: 991 Pembulatan 500", "NMID: AA23  Potongan 1000", "Jl. Merpati 101 Ongkir 2700",
    "Jalan Sari 102 Bandung 40135 Total 26000", "Alamat: Jl. Baru Biaya 500",
    "Jl. Uji    Ongkir 9000", "Jln. Satu No. 12   Bayar 26000", "Alamat tujuan: Kampus 2   Total 10000",
    "Jl. Dago 155 Ongkir 15000", "Jl. Dago 155 Netto 21000", "No. Ref: Ongkir 5000",
    # Zero-padded payments and prices next to room, table and terminal labels
    "NETTO 020000", "Dibayarkan 020000", "TUKAR POIN 005000", "Tagihan akhir 00020000",
    "Sewa meja 20000", "Tambahan kamar 25000", "Sewa terminal 2000", "DIBAYARKAN 00020000",
    "Bayar bersih 0000012000", "Biaya lain 001500", "Potong poin 000750", "Kembali tunai 00500 lagi",
    "Tagihan baru 000012345678", "Dibebankan 0005000", "Potongan akhir 09000", "Uang kembali 000500 saja",
    "Sewa kamar 700", "Harga meja 1200", "Tarif terminal 5500", "Tambahan room 3000", "Sewa table 400",
    "Kamar 204  Biaya 001500", "Terminal ID 01234567  Tagihan 024000", "Air 500ml  005000",
    "Telp 0215551234 500", "WA 081234567890 500", "NPWP 01.234.567.8-901.000 05000",
    "WA 0812345678 500", "Meja 150 rb", "Kamar 204 20000",
    "Meja 20000", "Kamar 25000", "Terminal 25000", "Dibayarkan 020000000",
    "Kamar 101-25000", "Jl. Dago 155 Charge 27500", "Dibayarkan 080000000",
])
def test_review_money_in_other_text_clears_amount(client, line):
    assert read(client, PAID + "Total Rp25.000\n" + line + "\nBaris asing")[0] is None


@pytest.mark.parametrize("line", [
    "Jl. Melati 12   Tagihan 31000", "Jl. Mawar 8   Ongkos 12000", "No. Ref: RP 27500", "Loket 20000",
    "No. Ref: A321    Biaya Admin 2500\nID Transaksi: QR123    Total Bayar 27500",
    "Alamat: Jl. Melati   Ongkir 5000\nNo. Pesanan: A05   Total Bayar 30000",
    "TUKAR POIN 005000\nNETTO 020000", "Saldo Rp1234", "Diskon 0%", "Meja 2", "Es teh 50ml",
    "No. Ref: A321 2", "WA 0812345678 500", "Tanggal transaksi: 27 Des 2026 5", "15:00 5",
    "NPWP 01.234.567.8-901.000 lain", "Telepon 0215551234 2", "Total 25000 2", "QRIS Rp20.000",
    "12 Zyx 25", "Tanggal transaksi: 27 Des 2026 09:00 1.000.000", "No. Ref: 1000rb",
])
def test_review_requires_complete_number_rows(client, line):
    assert read(client, PAID + "Total makanan Rp25.000\n" + line + "\nSalinan")[0] is None


@pytest.mark.parametrize("heading", [
    "Pick-up", "Tercetak pada", "Paling lambat", "Bayar paling lambat", "Pay by", "Redeem by",
    "Masa aktif", "Tagihan bulan", "Billing cycle", "Diantar pada", "Tiba pada", "Event", "Undian",
    "Check-in", "Renewal", "Selesai pada", "Diprint", "Reprinted", "Collect by", "Dikirim pada",
    "Kode referensi 23:59", "Cetak ulang\n09:00", "Promo\n23:59", "Catatan: bungkus",
    "Salinan\nNo. Ref: --", "Jika pembayaran gagal, hubungi kami\n12:30",
])
def test_review_requires_known_preceding_row(client, heading):
    assert read(client, PAID + f"Total Rp35.000\n{heading}\n29 Des 2026")[2] is None


def test_review_unknown_words_and_second_columns():
    random = Random(901)
    for _ in range(40):
        word = "".join(random.choices("abcdefghijklmnopqrstuvwxyz", k=10))
        number = random.randint(10000, 99999)
        for line in (word, word + "\n12:34", word + " 12:34"):
            receipt = read_receipt(PAID + f"Total Rp25.000\n{line}\n27 Des 2026", for_review=True)
            assert not receipt.is_clear and receipt.spent_on is None
        for prefix in ("", "Jl. Melati 12 ", "No. Ref: A321 ", "WA 081234567890 "):
            receipt = read_receipt(PAID + f"Total Rp25.000\n{prefix}{word} {number}", for_review=True)
            assert not receipt.is_clear and receipt.amount is None


@pytest.mark.parametrize("shop, reference, phone", [
    ("Kedai Laut", "No. Ref: AB 1234", "WA 0812•0000•0000"),
    ("Warung Pagi", "ID Transaksi: QR123", "Telp (021) 555 1234"),
    ("Kafe Senja", "NMID ID12345", "WA +62 812-3456-7890"),
    ("Bakso Uji", "Kode referensi: ZZ-0123", "Telp: 021-5551234 (WA)"),
    ("Kios Barat", "No. Pesanan A05", "Telp 0812.3456.7890 (WA)"),
    ("Laundry Angin", "No. Transaksi 987654", "Hubungi WA 0812-0000-0101"),
    ("Kopi Bukit", "Ref: XY 000128", "081234567890"),
    ("Apotek Timur", "Merchant ID: S003", "Telepon 0215551234"),
])
def test_review_clean_number_rows(client, shop, reference, phone):
    text = (f"Pembayaran berhasil\nMerchant: {shop}\nTotal Rp25.000\nQRIS Rp25.000\n"
            f"{reference}\n{phone}\nTanggal transaksi: 27 Des 2026 11:23 WIB")
    assert read(client, text) == (25000, shop, "2026-12-27")


@pytest.mark.parametrize("before", [
    "", "Berhasil\n", "Bukti Pembayaran QRIS\n", "Kedai Biru\n", "Total Rp25.000\n",
    "Catatan: bungkus\nTanggal transaksi: ",
])
def test_review_safe_date_context(client, before):
    assert read(client, before + "27 Des 2026\nSalinan")[2] == "2026-12-27"


@pytest.mark.parametrize("text", [
    PAID + "No. Ref: AB 12\n27 Des 2026\nTotal Rp25.000",
    "No. Ref: A321\n27 Des 2026\nSalinan",
    "No. Ref: AB 1234\n15:45 WIB\n27 Des 2026\nSalinan",
])
def test_review_drops_date_below_reference(client, text):
    assert read(client, text)[2] is None


def test_review_conflicting_dates_and_missing_success(client):
    text = "Kedai Biru\nTotal Rp25.000\nTanggal transaksi: 27 Des 2026\nSalinan"
    assert read(client, text)[0] is None
    assert read(client, text + "\nTanggal cetak: 28 Des 2026")[2] is None
    assert read(client, text + "\nCatatan: 28 Des 2026")[2] is None
    assert read(client, text + "\nTunai 30.000\nKembali 5.000")[0] is None


@pytest.mark.parametrize("details", [
    "Total Rp25.000\nNominal", "QRIS Rp25.000\nDebit Rp25.000\nSalinan", "QRIS 1234\nSalinan",
])
def test_review_requires_consistent_payment_columns(client, details):
    assert read(client, PAID + details)[0] is None


@pytest.mark.parametrize("part", [
    "status ", "status:\n", "a ", "a.", "1", "0", "0 ", "1-", "1.000", "no ", "jl ", "tanpa ", "dana ", "#1",
    "sampai ", "date-", "- ", "2 porsi ", "Kamar 204\n", "15:45\n", "27 Des 2026\n", "di", "bukan ", "(0",
    "Jl. ", "Jl. Merak 123 Bandung ", "0•", "s.d. ", "Promo\n23:59\n", "No. Ref: AB 1234\n",
])
def test_review_stays_fast_on_hostile_text(part):
    for text in (part * 10000, PAID + "Merchant: " + part * 10000):
        started = process_time()
        read_receipt(text[:10000], for_review=True)
        assert process_time() - started < 0.1


def test_ipv6_slash64_and_ipv4_mapped_limits(monkeypatch):
    now = 0
    limit = main.ReadLimit(clock=lambda: now, max_clients=3)
    for i in range(1, 61):
        assert limit.retry_after(f"2001:db8:1:2::{i:x}") == 0
    assert len(limit.clients) == 1
    assert limit.retry_after("2001:db8:1:2::3d") == 60
    assert limit.retry_after("2001:db8:1:2:ffff:ffff:ffff:ffff") == 60
    assert limit.retry_after("2001:db8:1:3::1") == 0
    assert limit.retry_after("192.0.2.10") == 0
    for i in range(59):
        host = "::ffff:192.0.2.10" if i % 2 == 0 else "::ffff:c000:020a"
        assert limit.retry_after(host) == 0
    assert len(limit.clients) == 3
    assert limit.retry_after("192.0.2.10") == 60
    assert limit.retry_after("::ffff:192.0.2.10") == 60
    # Table is full with 3 distinct keys; a 4th unrelated IP waits and does not evict live keys.
    assert limit.retry_after("198.51.100.1") == 60
    assert limit.retry_after("2001:db8:1:3::2") == 0
    now = 60
    assert limit.retry_after("2001:db8:1:2::abcd") == 0
    assert main.rate_limit_key("fe80::1%en0") == main.rate_limit_key("fe80::2%en1") == "fe80::/64"
    assert main.rate_limit_key(None) is None
    assert main.rate_limit_key("testclient") == "testclient"

    # HTTP-level check through the middleware
    http_now = 0
    monkeypatch.setattr(main, "read_limit", main.ReadLimit(clock=lambda: http_now))
    v6_a = TestClient(main.app, client=("2001:db8:abcd:1::1", 5000))
    v6_b = TestClient(main.app, client=("2001:db8:abcd:1:9999::2", 5000))
    for _ in range(60):
        assert v6_a.post(PATH, json=BODY).status_code == 200
    blocked = v6_b.post(PATH, json=BODY)
    assert blocked.status_code == 429
    assert blocked.headers["Retry-After"] == "60"

    v4 = TestClient(main.app, client=("192.0.2.42", 5000))
    v4_mapped = TestClient(main.app, client=("::ffff:192.0.2.42", 5000))
    for _ in range(60):
        assert v4_mapped.post(PATH, json=BODY).status_code == 200
    assert v4.post(PATH, json=BODY).status_code == 429
