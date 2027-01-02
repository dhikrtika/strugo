"""Invented QRIS examples, variations, unsafe edits and save boundaries."""

import re
from datetime import date
from random import Random
from time import process_time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import main
from auth import create_session, get_or_create_user
from receipt_reader import BLOCKED, read_receipt

EXAMPLES = {
    "bca_mobile": (32500, "WARUNG KOPI CEMARA", "2026-02-14", """BERHASIL
Pembayaran QRIS
Tanggal : 14 Feb 2026
Waktu : 11:20:05
Merchant : WARUNG KOPI CEMARA
Nominal : IDR 32,500.00
RRN : 102938475
No. Referensi : 9900120260214112005000QRS000111222"""),
    "mybca": (48000, "BAKMI GANG BARU", "2026-02-18", """myBCA - Bukti Transaksi
Status: Pembayaran Berhasil
Tanggal & Waktu: 18 Feb 2026 12:15:40 WIB
Jenis Transaksi: Pembayaran QRIS
DETAIL TRANSAKSI
Merchant: BAKMI GANG BARU
Lokasi: BANDUNG, 40115, ID
Sumber Dana: TAHAPAN XPRESI - 1020****88
Nominal / Total Bayar: IDR 48,000.00
INFORMASI SISTEM
Pengakuisisi (Acquirer): BCA
Merchant PAN: 9360000000000000001
Terminal ID: A1BC0001
RRN (Retrieval Reference Number): 554433221
No. Referensi: 9900120260218121540000QRS000333444
Simpan bukti transaksi ini sebagai referensi yang sah. PT Bank Central Asia Tbk berizin dan diawasi oleh Otoritas Jasa Keuangan & Bank Indonesia."""),
    "livin_mandiri": (24500, "Kedai Teh Melati", "2026-02-21", """BANK MANDIRI
LIVIN' BY MANDIRI
PEMBAYARAN BERHASIL
Halo, DINA PRATIWI
Berikut adalah detail transaksi QRIS Anda:
Merchant : Kedai Teh Melati
ID Merchant : M000000000012345
Tanggal : 21 Februari 2026
Jam : 16:05:10 WIB
Nominal Transaksi : Rp 24.500,00
Biaya Transaksi : Rp 0,00
Total Transaksi : Rp 24.500,00
No. Referensi : 2602211605100001
No. Referensi QRIS : 400000111222
Sumber Dana : Mandiri Tabungan ****5678
Simpan struk/bukti ini sebagai referensi transaksi Anda.
Terima kasih telah bertransaksi di Livin'"""),
    "brimo": (18000, "Waroeng Nasi Pagi", "2026-03-05", """BRI / BRImo
TRANSAKSI BERHASIL
Jenis Transaksi : QRIS Bayar
Tanggal Transaksi : 05 Mar 2026, 08:45:12 WIB
Nomor Referensi : 900112233445
Nama Merchant : Waroeng Nasi Pagi
ID Terminal : A01
Merchant PAN : 936000000000000002
Sumber Dana : Bank BRI
No. Rekening : 1111 **** **** 222
Nama Sumber Dana : Budi Santoso
Nominal : Rp18.000
Biaya Admin : Rp0
TOTAL TRANSAKSI : Rp18.000
INFORMASI:
Biaya Termasuk PPN (Apabila Dikenakan/Ada)
PT. Bank Rakyat Indonesia (Persero) Tbk."""),
    "gopay": (20000, "Kopi Sudut Kampus", "2026-03-10", """Detail Transaksi
Pembayaran Berhasil
Kopi Sudut Kampus
10 Mar 2026, 15:10 WIB
Metode pembayaran : GoPay / QRIS
Harga : Rp 25.000
Diskon : -Rp 5.000
Biaya : Rp 0
GoPay Coins : +500
Total pembayaran : Rp 20.000
ID transaksi : IDPAY20260310000111222
No. Referensi : REF-000111222333"""),
    "dana": (20000, None, "2026-03-12", """Pembayaran Berhasil
12 Mar 2026 • 19:22 WIB
Bakso Pak Tono
Detail Transaksi
Harga : Rp22.000
Voucher : -Rp2.000
Total Bayar : Rp20.000
Metode Pembayaran : Saldo DANA / QRIS
ID Transaksi : 20260312000111222333
Order ID : ORD-000999888"""),
    "ovo": (35000, "Roti Hangat Jaya", "2026-03-15", """OVO
STATUS TRANSAKSI : PEMBAYARAN BERHASIL
Nama Merchant : Roti Hangat Jaya
ID Merchant (MID) : ID1020000000001
Terminal ID : T001
Metode Pembayaran : QRIS
Sumber Dana : OVO Cash
Tanggal & Waktu : 15 Mar 2026 - 09:30:00 WIB
Nomor Referensi : 778899001122
No. Resi / Trx ID : OVO202603150001
Harga / Pembelian : Rp 35.000
Biaya Admin : Rp 0
Total Pembayaran : Rp 35.000
OVO Points Didapat : +350 Points
Layanan Pelanggan OVO: 1-500-696"""),
    "shopeepay": (13500, "Fotokopi Pelita", "2026-03-19", """Rincian Pembayaran
Status : Berhasil
Dibayar ke : Fotokopi Pelita
Waktu Transaksi : 19-03-2026 13:40
Metode Pembayaran : ShopeePay / QRIS
Subtotal : Rp15.000
Koin Shopee : -Rp1.500
Total Pembayaran : Rp13.500
No. Referensi : SPP2026031900012345"""),
}

PAID = "Pembayaran QRIS Berhasil\nMerchant: Kopi Uji\n"
TOTAL = PAID + "Total Rp25.000\n"
TODAY = "2026-12-28"


def test_eight_previews_and_save_boundary(db, monkeypatch):
    monkeypatch.setattr(main, "read_limit", main.ReadLimit())
    session = create_session(db, get_or_create_user(db, "example"))
    headers = {"Authorization": "Bearer " + session["token"]}
    with TestClient(main.app) as client:
        for amount, shop, day, text in EXAMPLES.values():
            body = {"today": TODAY, "text": text}
            result = client.post("/v1/receipts/read", json=body)
            assert result.status_code == 200
            assert result.json() == {"amount": amount, "merchant": shop, "spent_on": day, "is_clear": False}
            save = client.post("/v1/receipts", headers=headers, json={**body, "request_id": str(uuid4())})
            assert save.status_code == 422 and save.json()["error"]["code"] == "amount_not_found"


@pytest.mark.parametrize("detail, clear", [
    ("Sumber Dana: OVO Points", False),
    ("Metode pembayaran: OVO Points", False),
    ("Payment Method: GoPay Coins", False),
    ("Sumber Dana: Koin Shopee", False),
    ("Sumber Dana\nOVO Points", False),
    ("Metode pembayaran\nGoPay Coins ****1234", False),
    ("Sumber Dana: OVO Points ****1234", False),
    ("Pakai Kopi Points", False),
    ("Sumber Dana: OVO Cash", True),
    ("Metode pembayaran: GoPay", True),
    ("Sumber Dana: DANA", True),
    ("Merchant: Kopi Points", True),
    ("Merchant: Toko Koin", True),
])
def test_points_read_and_save(db, monkeypatch, detail, clear):
    monkeypatch.setattr(main, "read_limit", main.ReadLimit())
    session = create_session(db, get_or_create_user(db, "example"))
    headers = {"Authorization": "Bearer " + session["token"]}
    text = f"Pembayaran QRIS Berhasil\n{detail}\n18 Agu 2026\nTotal Rp46.000"
    body = {"today": TODAY, "text": text}
    with TestClient(main.app) as client:
        result = client.post("/v1/receipts/read", json=body)
        save = client.post("/v1/receipts", headers=headers, json={**body, "request_id": str(uuid4())})
    assert result.status_code == 200
    assert (result.json()["is_clear"], result.json()["amount"], save.status_code) == (
        (True, 46000, 201) if clear else (False, None, 422))
    if not clear:
        assert save.json()["error"]["code"] == "amount_not_found"


def test_points_earned_keep_review_amount():
    assert preview(TOTAL + "OVO Points Didapat : +350 Points").amount == 25000


def test_points_before_source_label_clear_review_amount():
    text = "Total Rp25.000\nMerchant: Kopi Uji\nPembayaran QRIS Berhasil\nOVO Points\nSumber Dana\nKode booking"
    assert preview(text).amount is None
    assert not read_receipt(text).is_clear


@pytest.mark.parametrize("sources", [
    "Metode Pembayaran\nSumber Dana\nQRIS\nOVO Points",
    "QRIS\nOVO Points\nMetode Pembayaran\nSumber Dana",
    "Metode Pembayaran : QRIS\nSumber Dana : OVO Cash\nOVO Points",
])
def test_ovo_points_columns(sources):
    text = EXAMPLES["ovo"][3].replace("Metode Pembayaran : QRIS\nSumber Dana : OVO Cash", sources)
    assert preview(text).amount is None
    assert not read_receipt(text).is_clear


@pytest.mark.parametrize("detail", [
    "Metode: OVO Points", "Metode Bayar: OVO Points", "Sumber Pembayaran: OVO Points",
    "Sumber Dana: OVO Point", "Metode Pembayaran: Poin", "Sumber Dana: Poin OVO",
    "Sumber Dana: BRIPoin", "Sumber Dana: Livin' Poin", "Pakai GoPay Coins",
    "Tukar Koin Shopee", "Tukar Poin", "Metode Bayar\nBRIPoin", "Sumber Pembayaran\nGoPay Coins",
])
def test_other_points_payments(detail):
    text = PAID + f"Tanggal: 12 Mar 2026\nTotal Rp25.000\n{detail}\nSalinan"
    assert preview(text).amount is None
    assert not read_receipt(text).is_clear


@pytest.mark.parametrize("tail, field", [
    ("Merchant: Kopi Uji\nTanggal: 12 Mar 2026\nSisa Saldo\nTotal Pembayaran\nRp100.000\nLihat detail", "amount"),
    ("Merchant: Kopi Uji\nTanggal: 12 Mar 2026\nLimit Harian\nNominal\nRp5.000.000", "amount"),
    ("Merchant: Kopi Uji\nTanggal: 12 Mar 2026\nCashback\nTotal Bayar\nRp2.500", "amount"),
    ("Total Rp25.000\nTanggal: 12 Mar 2026\nSumber Dana\nMerchant\nTAHAPAN XPRESI\nBudi Jaya", "merchant"),
    ("Total Rp25.000\nJatuh Tempo\nTanggal Transaksi\n20 Mar 2026", "spent_on"),
    ("Total Rp25.000\nMasa Berlaku\nTerminal ID: A1\nTanggal: 20 Mar 2026\nSalinan", "spent_on"),
    ("Total Rp25.000\nJadwal Berikutnya\nRRN: 123\nTanggal: 20 Mar 2026\nSalinan", "spent_on"),
    ("Total Rp25.000\nVoucher berlaku\nNo. Referensi: 123\nTanggal: 20 Mar 2026\nSalinan", "spent_on"),
    ("Total Rp25.000\nUnknown\nRRN: 123\nTanggal: 20 Mar 2026\nSalinan", "spent_on"),
    ("Total Rp25.000\nMetode Pembayaran\nSumber Dana\nQRIS\nOVO Points", "amount"),
])
def test_ambiguous_rows(tail, field):
    text = "Pembayaran QRIS Berhasil\n" + tail
    assert getattr(preview(text), field) is None
    assert not read_receipt(text).is_clear


def test_reward_rows_preserve_review_amount():
    assert preview(TOTAL + "Poin didapat").amount == 25000
    assert preview(TOTAL + "OVO Points Didapat\n+350 Points").amount == 25000


def preview(text):
    return read_receipt(text, for_review=True)


@pytest.mark.parametrize("app", EXAMPLES)
def test_layout_variants(app):
    amount, shop, day, text = EXAMPLES[app]
    variants = (
        re.sub(r" *: +", "\n", text), re.sub(r" *: +", " ", text), text.upper(),
        text.replace(" ", "   "), text + "\nBagiin bukti bayar", "\n".join(reversed(text.splitlines())),
    )
    for variant in variants:
        result = preview(variant)
        assert result.amount in (amount, None)
        assert result.merchant in (shop, shop and shop.upper(), None)
        assert result.spent_on in (date.fromisoformat(day), None)
        assert not result.is_clear
    assert preview(variants[0]).amount == amount
    if app in ("dana", "gopay", "shopeepay"):
        assert preview(variants[-1]).amount == amount


@pytest.mark.parametrize("details, expected", [
    ("Nominal Rp24.500,00\nBiaya Transaksi Rp500\nTotal Rp25.000", 25000),
    ("Total Rp25.000\nNominal Rp24.500\nBiaya Admin Rp500", 25000),
    ("Harga Rp28.000\nDiskon -Rp2.000\nKoin Shopee -Rp1.000\nTotal Rp25.000", 25000),
    ("Nominal Rp24.500\nBiaya Rp500", None),
    ("Total Rp25.000\nBiaya Admin\nRp500", None),
    ("Harga Rp28.000\nDiskon -Rp2.000\nTotal Rp25.000", None),
    ("Subtotal Rp26.000\nKoin Shopee -Rp900\nTotal Rp25.000", None),
    ("Harga Rp25.000\nGoPay Coins -500\nTotal Rp25.000", None),
    ("Harga Rp25.000\nTip Rp1.000\nTotal Rp25.000", None),
    ("Nominal Rp25.000\nTotal Rp26.000", None),
    ("Total Rp25.000\nTotal Rp27.000", None),
    ("Total Rp25.000\nSaldo setelah pembayaran Rp15.000", None),
    ("Total Rp25.000\nPromo Rp5.000", None),
    ("Total Rp25.000\nSplit bill", None),
    ("Total Rp25.000\nCicilan", None),
    ("Total Rp25.000\nTop Up Berhasil", None),
    ("Total Rp25.000\nJenis Transaksi: Transfer", None),
    ("Transfer berhasil\nTotal Rp25.000", None),
    ("Nominal Rp25.000\nGoPay Coins Rp500\nTotal Rp24.500", None),
    ("Harga Rp25.000\nGoPay Coins -500\nTotal Rp24.500", 24500),
    ("Nominal Rp25.000\nBiaya Admin Rp0\nTip Rp500\nTotal Rp25.500", None),
    ("Nominal Rp25.000\nBiaya Admin Rp0\nPromo Rp500\nTotal Rp24.500", None),
    ("Total Rp25.000\nNo. Pesanan\nBiaya Rp2000 X", None),
    ("Total Rp25.000\nNo. Pesanan\nNominal Rp500", None),
    ("Total Rp25.000\nSisa saldo\nDiskon Rp1000", None),
    ("Total Rp25.000\nPenerima\nBiaya Rp500", None),
    ("Total Rp25.000\nKoin Shopee dipakai", None),
    ("Total Rp25.000\nSumber Dana: OVO Points", None),
    ("Nominal IDR 32,500.00", 32500), ("Nominal Rp 32.500,00", 32500),
    ("Nominal Rp32,50", None), ("Nominal IDR 32,500,00", None),
])
def test_review_amount(details, expected):
    assert preview(PAID + details + "\nSalinan").amount == expected


def test_transfer_and_booking_are_not_a_qris_purchase():
    text = "Pembayaran QRIS Berhasil\nTotal Rp25.000\nSalinan\n"
    assert preview(text + "Transfer berhasil").amount is None
    assert preview(text + "Tanggal pesanan 12 Mar 2026").spent_on is None


@pytest.mark.parametrize("detail", [
    "RRN 123456", "Merchant PAN 936000000000000002", "ID Merchant A123", "Terminal ID T021",
    "No. Referensi QRIS 001234", "No. Rekening 1111 **** **** 222", "Sumber Dana: Mandiri Tabungan ****5678",
    "Lokasi: BANDUNG, 40115, ID", "Jam 11:30 WIB", "Biaya Admin Rp0", "OVO Points Didapat +350 Points",
])
def test_only_complete_numeric_rows(detail):
    result = preview(TOTAL + detail + "\nSalinan")
    assert (result.amount, result.merchant) == (25000, "Kopi Uji")
    for extra in (" 1250", " x", " Rp500", " Tagihan 1250"):
        assert preview(TOTAL + detail + extra + "\nSalinan").amount is None


@pytest.mark.parametrize("detail", [
    "Merchant PAN 123456789012345678", "ID Merchant M0123", "Halo, Kopi Uji", "Nama Sumber Dana: Kopi Uji",
    "Pengakuisisi (Acquirer): Kopi Uji", "Bank Kopi Uji", "Nama Sumber Dana\nKopi Uji",
    "Merchant\nHalo, Pengguna Uji", "Merchant\nPengakuisisi (Acquirer) BCA", "Merchant\nID Merchant ABC",
    "Merchant\nTerminal ID ABC", "Merchant\nRRN ABC",
])
def test_not_a_shop(detail):
    assert preview(f"Pembayaran QRIS Berhasil\n{detail}\nTotal Rp25.000\nSalinan").merchant is None


@pytest.mark.parametrize("heading", ["Booking", "Jatuh tempo", "RRN 123456", "ID Merchant M123", "Catatan"])
def test_uncertain_dates(heading):
    assert preview(TOTAL + heading + "\n12 Mar 2026\nSalinan").spent_on is None
    assert preview(TOTAL + "Tanggal 12 Mar 2026\n" + heading + "\n13 Mar 2026\nSalinan").spent_on is None
    expected = date(2026, 3, 12) if heading in ("RRN 123456", "ID Merchant M123") else None
    assert preview(TOTAL + heading + "\nTanggal & Waktu: 12 Mar 2026 - 13:40 WIB\nSalinan").spent_on == expected
    assert preview(TOTAL + heading + "\nTanggal Transaksi: 12 Mar 2026\nSalinan").spent_on == date(2026, 3, 12)


@pytest.mark.parametrize("status", [
    "Pembayaran Gagal", "Transaksi Diproses", "Transaksi Tertunda", "Dalam Proses", "Menunggu", "Pending",
    "Pengembalian Dana", "Refund Berhasil", "Uang sudah kembali ke saldo", "Dana dikembalikan",
    "Saldo telah dikembalikan", "Dana sudah kembali", "Uang telah kembali ke saldo", "Refunded",
    "Saldo telah dikem\nbalikan", "Uang sudah kem\nbali ke saldo",
])
def test_unpaid_even_with_success(status):
    for line in {status, status.replace(" ", "\n", 1), status.replace(" kembali", "\nkembali")}:
        for text in [example[-1] + "\n" for example in EXAMPLES.values()] + [
            TOTAL, "Pembayaran QRIS Berhasil\nTotal Rp25.000\nMerchant: ",
        ]:
            receipt = text + line
            assert preview(receipt).amount is None
            assert not read_receipt(receipt).is_clear


def test_blocked_alternatives():
    for status in [
        "konfirmasi", "masukkan pin", "geser untuk bayar", "lanjutkan pembayaran", "bayar sekarang",
        "pay now", "payment required", "dp", "uang muka", "down payment", "cicilan", "angsuran", "instalment",
        "pay later", "1paylater", "kredivo", "akulaku", "indodana", "home credit", "kasbon", "tenor",
        "pinjam", "spinjam", "loan", "dana tunai", "atome", "ada kami", "julo", "kredit pintar", "easy cash",
        "dana cita", "pembatalan", "kembali dana", "koreksi kredit", "batas pembayaran", "payment deadline",
        "nota sementara", "proforma", "isi ulang", "tambah saldo", "penambahan saldo", "tarik saldo",
        "penarikan dana", "cash out", "withdrawal", "terima uang", "dana diterima", "saldo masuk",
        "pemasukan", "incoming", "refund", "pengembalian", "reversal", "void", "retur", "top up", "isi saldo",
        "dana sudah kembali", "dikembalikan", "D i k e m b a l i k a n", "kembali ke saldo",
        "saldo berhasil ditambahkan", "tarik tunai", "setoran", "pencairan", "gaji", "uang masuk",
        "diterima dari", "menerima uang", "gagal", "batal", "dibatalkan", "menunggu", "menanti", "pending",
        "failed", "unsuccessful", "ditunda", "tertunda", "ditangguhkan", "dalam proses", "kedaluwarsa",
        "expired", "cancelled", "cancel", "ditolak", "declined", "denied", "diproses", "unpaid", "belum",
        "tidak", "not", "false", "time out", "perlu dibayar", "deferred", "masih berjalan", "rejected",
        "silakan bayar", "harap bayar", "lakukan pembayaran", "selesaikan pembayaran", "ulangi pembayaran",
        "bayar sebelum", "jika pembayaran berhasil",
    ]:
        assert BLOCKED.fullmatch(status), status


def test_kembali_without_a_refund():
    assert preview(TOTAL + "Terima kasih, datang kembali").amount == 25000
    assert preview(TOTAL.replace("Kopi Uji", "Kembali Ngopi")).amount == 25000
    assert preview(PAID + "Total Rp25.000\nTunai Rp25.000\nKembalian Rp0").is_clear


def test_random_edits():
    random = Random(8217)
    for amount, _, day, text in EXAMPLES.values():
        for _ in range(50):
            lines = text.splitlines()
            index = random.randrange(len(lines))
            word = "".join(random.choices("abcdefghijklmnopqrstuvwxyz", k=7))
            extra = random.choice(("", "Total ", "RRN ", "No. Ref: ", "Tanggal ", lines[index] + " "))
            lines[index:index + random.randrange(2)] = [f"{extra}{word} {random.randint(100, 99999)}"]
            edited = "\n".join(lines)
            result = preview(edited)
            assert result.amount in (None, amount)
            assert result.spent_on in (None, date.fromisoformat(day))
            assert not result.is_clear and not read_receipt(edited).is_clear


@pytest.mark.parametrize("part", [
    "RRN: 0\n", "Merchant PAN: ", "Lokasi: A ", "Sumber Dana **** ", "Tanggal & Waktu ",
    "Biaya Admin\n", "Uang sudah ", "No. Referensi: A-", "OVO Points Didapat +", "ID Merchant\n",
])
def test_hostile_layouts(part):
    text = (TOTAL + part * 10000)[:10000]
    start = process_time()
    preview(text)
    assert process_time() - start < 0.1


def test_long_source_separator():
    start = process_time()
    assert preview(("Sumber Dana" + ":" * 10000)[:10000]).amount is None
    assert process_time() - start < 0.1


@pytest.mark.parametrize("extra", [
    "RRN\nStatus: Proses verifikasi", "Merchant PAN\nStatus: Antre",
    "Terminal ID\nPayment status: On review", "No. Referensi QRIS\nStatus transaksi: Diperiksa",
    "RRN\nGoPay Coins digunakan", "RRN\nBiaya Admin", "RRN\nDiskon",
    "ID Merchant\nVoucher", "No. Referensi\nBiaya Transaksi", "Jam\nKoin Shopee",
    "Total Bayar\nSalinan", "Diskon\nKeterangan", "Biaya Layanan\nSelesai",
    "Sumber Dana: OVO Points ****1234", "Sumber Dana: GoPay Coins ****2345",
    "Sumber Dana: Koin Shopee ****3456", "Metode Pembayaran\nOVO Points ****4567",
    "Payment Method=OVO Points\nSalinan", "Sumber Dana—Koin Shopee\nSalinan",
    "No. Pesanan\nSumber Dana: OVO Points", "No. Ref\nMetode Pembayaran: GoPay Coins",
    "Sisa saldo\nPayment Method: Koin Shopee", "Kode booking\nSumber Dana\nOVO Points",
    "Nominal / Total Bayar Rp24.000\nBiaya Admin Rp1.000",
    "Nominal/Total Bayar Rp26.000\nVoucher -Rp1.000",
    "Nominal / Total Bayar\nRp24.500\nBiaya Transaksi Rp500",
    "Nominal / Total Bayar: Rp26.000\nKoin Shopee -Rp1.000",
    "Patungan", "Bagi Tagihan", "ID Merchant Rp900", "Harga Rp26.000\nGoPay Coins 1000",
    "Harga Rp1.025.000\nGoPay Coins -1000000", "Harga Rp24.500\nBiaya Admin 500",
    "Jatuh tempo Rp15000", "Akan kembali ke saldo", "D I K E M B A L I K A N", "di kem\nbali kan",
])
def test_unverified_debit(extra):
    assert preview(TOTAL + extra).amount is None


@pytest.mark.parametrize("details", [
    "Jatuh tempo\nTanggal 12 Mar 2026", "Tanggal lahir\nJam 11:10\nTanggal 12 Mar 2026",
    "Booking\nJam 13:00\n12 Mar 2026", "Jadwal\nWaktu: 15:30\nTanggal & Waktu\n12 Mar 2026",
    "Tanggal promo\nTanggal: 12 Mar 2026", "Penagihan\n12:30\nTanggal\n12 Mar 2026",
    "Kode Booking: A024\nJam 12:00\nTanggal 12 Mar 2026\nSalinan",
    "Lokasi: BANDUNG, 40115, ID\nTanggal 12 Mar 2026",
])
def test_generic_date_needs_context(details):
    assert preview(TOTAL + details).spent_on is None


@pytest.mark.parametrize("details", [
    "12 Mar 2026\n1x Kopi Susu", "12 Mar 2026\nDapatkan Kopi Gratis",
    "Tanggal 12 Mar 2026\n2x Soto", "Tanggal Transaksi: 12 Mar 2026\nCoba Bakso Baru",
    "Tanggal & Waktu: 12 Mar 2026 13:00\nPromo Kopi", "Tanggal 31 Feb 2026\nKopi Manis",
    "Merchant\nLokasi\nBandung", "Nama Merchant\nJenis Transaksi\nQRIS",
    "Dibayar ke\nJam\n15:00", "Nama Toko\nID Terminal\nA02", "Merchant PAN ABC",
])
def test_no_invented_merchant(details):
    assert preview(f"Pembayaran QRIS Berhasil\n{details}\nTotal Rp25.000\nSalinan").merchant is None


@pytest.mark.parametrize("label, shop", [
    ("Merchant", "Kopi di Kembali Sore"), ("Nama Merchant", "Bakmi di Kembali Pagi"),
    ("Nama Toko", "Soto di Kembali Barat"), ("Dibayar ke", "Kafe di Kembali Timur"),
])
def test_kembali_shop_still_saves(label, shop):
    result = preview(f"Pembayaran QRIS Berhasil\n{label}: {shop}\nTotal Rp25.000")
    assert result.is_clear and (result.amount, result.merchant) == (25000, shop)


@pytest.mark.parametrize("footer", [
    "Terima kasih sudah belanja di Kembali Kopi", "Salam dari kami di Kembali Mart",
    "Sampai jumpa di Kembali Kafe", "Belanja lagi di Kembali Bakery",
])
def test_kembali_in_footer(footer):
    assert preview(TOTAL + footer).amount == 25000


def test_split_status_and_paid_total():
    text = "Status Transaksi: Bukti Pembayaran QRIS Berhasil\nMerchant: Kopi Uji\nTotal Rp25.000\nSalinan"
    assert preview(text).amount == preview(text.replace(": Bukti", "\nBukti")).amount == 25000
    assert preview(PAID + "Dibayar Rp25.000\nHarga Rp24.500\nBiaya Rp500\nSalinan").amount == 25000


@pytest.mark.parametrize("text", [
    "Transfer Berhasil\nKe: Rani Tirta\nBank BRI\n30 Sep 2026\nTotal Rp88.000",
    "Transfer Berhasil\nMerchant: Kopi Uji\nTotal Rp25.000\nSalinan",
    "Transfer Berhasil\nKepada: Rina\nNominal Rp25.000",
    "Bukti Transfer Berhasil\nNama Penerima: Sani\nTotal Bayar Rp25.000",
])
def test_personal_transfer(text):
    result = preview(text)
    assert result.amount is None and not result.is_clear
    if "Merchant:" not in text:
        assert result.merchant is None and result.spent_on in (None, date(2026, 9, 30))


@pytest.mark.parametrize("label", ["Merchant: ", "Nama Merchant\n", "Dibayar ke: "])
def test_transfer_in_shop_name(label):
    result = preview(f"Pembayaran QRIS Berhasil\n{label}Kopi Transfer Pagi\nTotal Rp25.000\nSalinan")
    assert (result.amount, result.merchant) == (25000, "Kopi Transfer Pagi")


def test_recognizable_one_word_shop():
    assert preview("Pembayaran QRIS Berhasil\nMerchant\nIndomaret\nTotal Rp25.000\nSalinan").merchant == "Indomaret"


def test_missing_and_inserted_layout_rows():
    random = Random(7521)
    layouts = []
    labels = {"No. Pesanan", "Kode Booking", "Total", "Sisa saldo", "Nama Toko", "Penerima", "Diskon"}
    for amount, shop, day, text in EXAMPLES.values():
        lines, positions = [], []
        for line in text.splitlines():
            parts = re.split(r" *: +", line, maxsplit=1)
            if len(parts) == 2:
                labels.add(parts[0])
                positions.append(len(lines) + 1)
            lines.extend(parts)
        layouts.append((amount, shop, date.fromisoformat(day), lines, positions))

    for amount, shop, day, lines, positions in layouts:
        for index in positions:
            word = "".join(random.choices("abcdefghijklmnopqrstuvwxyz", k=9))
            for extra in [None, word, *sorted(labels)]:
                tail = lines[index + 1:] if extra is None else [extra, *lines[index:]]
                result = preview("\n".join(lines[:index] + tail))
                assert result.amount in (amount, None)
                assert result.merchant in (shop, None)
                assert result.spent_on in (day, None)


@pytest.mark.parametrize("letter, ending", [
    ("ſ", "ſ\t"), ("a", "a\t"), ("i", "i\t"), ("0", "0\t"), ("ſ", "RE\tFUND\n"), ("ſ", "x\ty\n"),
])
def test_control_removal_stays_fast(letter, ending):
    text = (letter + "\n") * ((10000 - len(ending)) // 2) + ending
    start = process_time()
    result = preview(text)
    assert process_time() - start < 0.1
    assert result.amount is result.merchant is result.spent_on is None


@pytest.mark.parametrize("heading", [
    "BI-FAST\nTransaksi Berhasil\nKe: Rani",
    "KIRIM UANG\nBerhasil\nPenerima Rani Putri",
    "uang terkirim\nBerhasil\nPenerima: Rani",
    "Transaksi Berhasil\nPindah Dana",
    "Ke\nRani\nTransaksi Berhasil",
    "Berhasil\nPenerima: Rani Putri",
])
def test_issue55_personal_payment(heading):
    result = preview(f"{heading}\nTotal Rp25.000\nTanggal: 12 Mar 2026\nSalinan")
    assert result.amount is None and not result.is_clear


@pytest.mark.parametrize("detail", [
    "Ke: Kopi Senja", "Penerima\nKantin Pagi", "Merchant Kirim Uang Cell",
    "Ke: Kirim Uang Cell", "Penerima\nToko Pindah Dana", "Penerima Tukar Koin Cafe",
    "Merchant: Toko Pindah Dana", "Kopi Uji\nUntuk kirim uang gunakan aplikasi",
])
def test_issue55_shop_payment(detail):
    assert preview(f"Pembayaran QRIS Berhasil\n{detail}\nTotal Rp25.000\nSalinan").amount == 25000


@pytest.mark.parametrize("name", ["Pakai Koin Laundry", "TUKAR POIN MART", "tukar koin cafe", "Tukar Poin Alfamart"])
@pytest.mark.parametrize("label", ["Merchant\n", "Nama Merchant:\n", "Merchant: "])
def test_issue55_points_in_shop_name(name, label):
    text = f"Pembayaran QRIS Berhasil\n{label}{name}\nTotal Rp25.000"
    result = read_receipt(text)
    assert result.is_clear == ("\n" not in label)
    assert (result.amount, result.merchant) == (25000, name)
    assert preview(text).amount == 25000


@pytest.mark.parametrize("detail", [
    "Pakai Kopi Points\nMerchant\nPakai Koin Laundry",
    "Merchant:\nPakai Koin Laundry\nTukar Poin",
    "Merchant\nTukar Poin Mart\nTukar Poin Mart",
    "Pakai Koin Laundry\nMerchant\nPakai Koin Laundry",
    "Merchant\nPakai Kopi Points",
    "Merchant\nPakai Koin",
    "Lunas\nTukar Poin Mart",
    "Penerima\nTukar Poin Mart",
])
def test_issue55_points_payment(detail):
    assert not read_receipt(f"Pembayaran QRIS Berhasil\n{detail}\nTotal Rp25.000").is_clear


@pytest.mark.parametrize("detail", [
    "Lunas\nPenerima: Studio Pagi", "Pembayaran Berhasil\nPenerima: Langit Cerah",
    "Sukses\nWarung Pagi\nPenerima: Rumah Senja", "Pembayaran QRIS Berhasil\nKe: Studio Pagi",
])
def test_issue55_payment_evidence_with_recipient(detail):
    assert preview(f"{detail}\nTotal Rp25.000").amount == 25000


@pytest.mark.parametrize("heading", [
    "Pembayaran QRIS\nBerhasil\nPenerima: Rani Putri",
    "Transaksi Berhasil\nQRIS\nKe: Studio Pagi",
    "Berhasil\nPenerima: Studio Pagi\nMetode Pembayaran: QRIS",
    "Berhasil\nPenerima: Studio Pagi\nMetode Pembayaran\nQRIS",
    "Jenis Transaksi: Pembayaran QRIS\nTransaksi Berhasil\nPenerima: Ayam Geprek Bu Rani",
    "Jenis Transaksi\nQRIS Bayar\nTransaksi Berhasil\nPenerima: Rani",
    "Pembayaran QRIS Berhasil\nMerchant: Kopi Uji\nBI-FAST",
    "Pembayaran QRIS Berhasil\nMerchant: Studio Pagi\nMetode\nBI-FAST",
    "Pembayaran QRIS Berhasil\nMerchant: Kopi Uji\nSalinan\nKirim Uang",
    "Pembayaran QRIS Berhasil\nKopi Uji\nBI-FAST",
    "Pembayaran QRIS Berhasil\nPenerima: Kopi Uji\nBI-FAST",
    "Pembayaran QRIS Berhasil\nMerchant: Kopi Uji\nKirim uang ke semua bank gratis",
    "Pembayaran QRIS Berhasil\nMerchant: Kopi Uji\nPindah dana ke rekening lain gratis",
])
def test_qris_payment_keeps_preview_amount(heading):
    text = f"{heading}\nTotal Rp25.000\nTanggal: 12 Mar 2026"
    assert preview(text).amount == 25000
    assert not read_receipt(text).is_clear


@pytest.mark.parametrize("method", [
    "Jenis Transaksi: QRIS", "Metode: QRIS", "Metode Transaksi: QRIS", "Tipe Transaksi: QRIS",
    "Sumber Dana: QRIS", "Transaksi QRIS", "Pembayaran via QRIS", "Metode Pembayaran: GoPay / QRIS",
    "Pembayaran dengan QRIS", "Struk QRIS", "NMID: ID1023", "No. Referensi QRIS: 123456",
])
def test_qris_evidence_overrides_personal_transfer_in_preview(method):
    for detail in ("Penerima: Rani Putri", "Merchant: Studio Pagi\nBI-FAST"):
        text = f"{method}\nTransaksi Berhasil\n{detail}\nTotal Rp25.000\nTanggal: 12 Mar 2026"
        assert preview(text).amount == 25000
        assert not read_receipt(text).is_clear


@pytest.mark.parametrize("detail", [
    "RRN: 123456", "Transfer QRIS", "Jenis Transaksi: Antar Bank", "Promo QRIS", "QRIS",
    "Info Transaksi QRIS", "Jenis Transaksi: QRISku",
])
def test_reference_or_footer_is_not_qris_payment_evidence(detail):
    assert preview(f"Transaksi Berhasil\nKe: Rani\nTotal Rp25.000\n{detail}").amount is None


@pytest.mark.parametrize("heading", [
    "GoPay\nKirim uang ke Andi\nBerhasil", "SeaBank\nBerhasil\nBI-FAST ke Riko",
    "Transaksi Berhasil!\nKe: Rani", "Berhasil ✅\nKe: Rani", "Status: Berhasil\nKe: Rani",
    "Transaksi Selesai\nKe: Rani", "Transaction Successful\nKe: Rani", "Sukses\nKe: Rani",
    "Transaksi Berhasil\nPindah Dana Berhasil", "Transaksi Berhasil\nPindah Dana:",
    "Transaksi Berhasil\nUang Terkirim ✅", "Transaksi Berhasil\nJenis Transaksi: BI-FAST",
    "Transaksi Berhasil\nJenis Transaksi: Kirim Uang",
    "Status Transaksi: Berhasil\nKe: Rani", "Completed\nKe: Rani", "Berhasil\nMetode: BI-FAST",
    "Transaksi Anda Berhasil\nKe: Rani", "Transaksi Berhasil Diproses\nKe: Rani",
    "✅ Transaksi Berhasil\nKe: Rani",
])
def test_money_sent_to_a_person(heading):
    text = f"{heading}\nTotal Rp25.000\nTanggal: 12 Mar 2026"
    assert preview(text).amount is None
    assert not read_receipt(text).is_clear


@pytest.mark.parametrize("heading", [
    "Kirim Uang", "Uang Terkirim", "Pindah Dana", "BI-FAST", "BI FAST", "BIFAST",
    "Kirim uang kepada Wati", "Kirim Uang Ke: Irfan", "Kirim Uang Berhasil ke Dini",
    "Uang berhasil dikirim ke Dika", "Uang Berhasil Dikirim", "Pindah Dana Ke: Citra",
    "BI-FAST Ke: Putu Ayu", "Kirim Dana",
    "Metode Pembayaran: BI-FAST", "Payment Method: BI-FAST",
])
def test_send_money_without_recipient(heading):
    assert preview(f"Transaksi Berhasil\n{heading}\nTotal Rp25.000").amount is None


@pytest.mark.parametrize("detail", [
    "Kirim Uang ke Rani", "Jenis Transaksi: BI-FAST", "Uang Terkirim", "Kirim uang dengan aman",
])
def test_send_money_only_clears_amount_without_qris_or_shop(detail):
    assert preview(TOTAL + detail).amount == 25000
    assert preview(TOTAL.replace("QRIS ", "") + detail).amount == 25000
    assert preview(f"Transaksi Berhasil\n{detail}\nTotal Rp25.000\nTanggal: 12 Mar 2026\nSalinan").amount is None


@pytest.mark.parametrize("heading", [
    "Pembayaran Berhasil\nMerchant: Kopi Uji\nKirim Uang",
    "Pembayaran Berhasil\nMerchant: Kopi Uji\nKirim uang ke semua bank gratis",
    "Pembayaran Berhasil\nMerchant: Studio Pagi\nBI-FAST",
    "Lunas\nKopi Uji\nKirim uang ke semua bank gratis",
])
def test_shop_purchase_keeps_amount_with_transfer_menu(heading):
    assert preview(f"{heading}\nTotal Rp25.000\nTanggal: 12 Mar 2026").amount == 25000


@pytest.mark.parametrize("label", ["Merchant", "Nama Merchant:", "Dibayar ke"])
@pytest.mark.parametrize("name", ["Mixue", "Starbucks", "KFC", "Lawson"])
@pytest.mark.parametrize("menu", ["Kirim Uang", "Kirim uang ke semua bank gratis", "BI-FAST"])
def test_shop_below_merchant_label_keeps_only_amount(label, name, menu):
    text = f"Pembayaran Berhasil\n{label}\n{name}\n{menu}\nTotal Rp25.000"
    result = preview(text)
    assert result.amount == 25000 and result.merchant is None
    assert not result.is_clear and not read_receipt(text).is_clear


def test_shop_below_toko_label_keeps_amount():
    result = preview("Transaksi Berhasil\nToko\nKopi Uji\nKirim Uang\nTotal Rp25.000")
    assert result.amount == 25000 and result.merchant is None and not result.is_clear


@pytest.mark.parametrize("heading", [
    "Transaksi Berhasil\nKe: Kopi Uji\nKirim Uang", "Kirim Uang\nBerhasil\nKe: Kopi Rani",
    "Kirim Uang\nBerhasil\nMerchant: BCA", "Kirim Uang\nBerhasil\nMerchant\nMixue\nKe: Rani",
    "Kirim Uang\nBerhasil\nMerchant\nUnknown", "Berhasil\nMerchant\nBI-FAST",
    "Kirim Uang\nBerhasil\nMerchant\nRef\nMixue\nABC",
    "Kirim Uang\nBerhasil\nMerchant\nMixue\nUang kopi",
    "Kirim Uang\nBerhasil\nMerchant\nRani\nKe: Rani",
])
def test_transfer_needs_a_clear_shop_to_keep_amount(heading):
    assert preview(f"{heading}\nTotal Rp25.000").amount is None


@pytest.mark.parametrize("detail", [
    "Gunakan BI-FAST untuk kirim uang", "Ke: BCA", "Kirim Uangnya Lusa",
    "Merchant\nKirim Uang Cell", "Penerima\nKirim Uang Cell", "Penerima: Toko Pindah Dana",
    "Ke: Rani\nMerchant: Studio Pagi", "Ke: Rani\nWarung Pagi", "Ke: Kopi Pagi",
    "Ke: Mulia Cell", "Ke: Garden Cafe", "Penerima: Restoran Padang", "Penerima: Resto Padang",
    "Penerima: Barbershop Pagi",
])
def test_generic_success_without_a_personal_transfer(detail):
    text = f"Transaksi Berhasil\n{detail}\nTotal Rp25.000\nTanggal: 12 Mar 2026"
    assert preview(text + "\nSalinan").amount == 25000
    assert read_receipt(text).is_clear == (detail == "Ke: Kopi Pagi")


@pytest.mark.parametrize("shop", ["Seblak Teh Ani", "Kopi Uji", "Tukar Poin Mart"])
@pytest.mark.parametrize("detail, total", [
    ("Koin Shopee Rp2.000", "48.000"), ("Koin Rp25.000", "25.000"),
    ("Koin Shopee Rp25.000", "25.000"), ("Poin 25.000", "25.000"),
    ("Poin\nIDR 2,000", "25.000"), ("Koin Shopee\n25000", "25.000"),
    ("Koin Digunakan 25.000", "25.000"),
])
def test_possible_points_payment(shop, detail, total):
    text = f"Pembayaran QRIS Berhasil\nMerchant\n{shop}\n{detail}\nTotal Rp{total}\nTanggal: 12 Mar 2026"
    assert not read_receipt(text).is_clear
    assert preview(text).amount is None


@pytest.mark.parametrize("detail", [
    "Koin Shopee didapat: 250", "Koin Shopee didapat: 25000", "Poin 2.000", "Koin 200",
    "Koin Shopee 100", "Saldo Rp25.000", "Koin Rp0", "Poin Rp0", "Poin Anda 120",
])
def test_points_balance_or_reward_still_saves(detail):
    result = read_receipt(TOTAL + detail)
    assert result.is_clear and result.amount == 25000
