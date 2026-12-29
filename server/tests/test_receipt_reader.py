from dataclasses import asdict
from datetime import date
from time import perf_counter

import pytest

from receipt_reader import read_receipt


@pytest.mark.parametrize("text, amount, merchant, day", [
    ("PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\n"
     "Total Rp25.000\nBiaya admin Rp0\nNo. Ref 000000123456", 25000, "WARUNG BU SARI", 28),
    ("GoPay\nPembayaran berhasil\nRp18.500\nDibayar ke Kedai Awan\n2 Des 2026",
     18500, "Kedai Awan", 2),
    ("Bank Biru\nPenerima: Studio Pagi\nNominal Rp90.000\nBiaya Admin Rp500\n"
     "Total Pembayaran Rp90.500\n03/12/26", 90500, "Studio Pagi", 3),
    ("KIOS PAPAN\n04-12-2026\n2 x Pena Rp4.000\nSubtotal 8.000\n"
     "Pajak 800\nGrand Total 8.800\nTunai 10.000\nKembali 1.200", 8800, "KIOS PAPAN", 4),
    ("Toko\nBunga Laut\nTotal Bayar\n17.000\nTanggal\n05.12.2026", 17000, "Bunga Laut", 5),
    ("Merchant\nTanggal\nNominal\nAdmin\nTotal\nPasar Pita\n2026-12-06\n"
     "Rp7.000\nRp100\nRp7.100", 7100, "Pasar Pita", 6),
    ("Payment successful\nMerchant: Tea Cloud\nDate: 7 December 2026\n"
     "Total paid: IDR 31,000.00", 31000, "Tea Cloud", 7),
    ("BCA mobile\nQRIS\nTransaksi Sukses\n08/12/2026\nRp500", 500, None, 8),
    ("Kepada: Bakmi 88\nNominal: Rp12.000", 12000, "Bakmi 88", None),
])
def test_layouts(text, amount, merchant, day):
    result = read_receipt(text)
    assert result.amount == amount
    assert result.merchant == merchant
    assert result.spent_on == (date(2026, 12, day) if day else None)


@pytest.mark.parametrize("text, expected", [
    ("Rp25.000", 25000), ("Rp 25.000", 25000), ("RP25.000,00", 25000),
    ("IDR 25,000.00", 25000), ("IDR 25,000", 25000), ("Total 25.000", 25000),
    ("Rp1.250.000", 1250000), ("Rp500", 500), ("Rp1.000.000.000", 1000000000),
    ("Rp1", 1), ("Rp25000.00", 25000), ("Rp25000,00", 25000),
])
def test_money(text, expected):
    assert read_receipt(text).amount == expected


@pytest.mark.parametrize("value", [
    "Rp0", "1000000001", "Rp25.00.0", "Rp25,000.50", "Rp25.000,01",
    "-Rp500", "Rp-500", "- 500", "Rp1,234.567", "Rp25.000.00", "500" * 3330,
])
def test_invalid_money(value):
    assert read_receipt("Total " + value).amount is None


@pytest.mark.parametrize("label", [
    "Biaya admin", "No. Ref", "ID Transaksi", "Telepon", "No Kartu", "NMID",
    "Tanggal", "Waktu", "Saldo", "Diskon", "Cashback", "Poin", "Pajak", "Tip",
    "Tunai", "Kembali", "Harga satuan", "Tax", "Balance", "Change", "Total Diskon",
])
def test_excluded_fields(label):
    for separator in (": ", "\n"):
        assert read_receipt(label + separator + "Rp9.000").amount is None


@pytest.mark.parametrize("text, expected", [
    ("Subtotal Rp5.000\nTotal Rp6.000", 6000),
    ("Nominal 7000\nTotal Bayar 8000", 8000),
    ("Nominal 7000\nTotal Rp0", None),
    ("Total Rp500\nGrand Total Rp600", None),
    ("Rp500\nRp600", None), ("Nominal 500\nNominal 600", None),
    ("Rp500\nRp500", 500), ("Total 500\nTotal Rp500", 500),
    ("Es teh Rp500", None), ("1 x Roti\nRp500", None), ("25000", None),
])
def test_amount_choice(text, expected):
    assert read_receipt(text).amount == expected


@pytest.mark.parametrize("text", [
    "28 Des 2026", "28 dEsEmBeR 2026", "28 December 2026", "28/12/2026",
    "28-12-2026", "28.12.2026", "2026-12-28", "28/12/26", "28 DEC 2026",
])
def test_dates(text):
    assert read_receipt(text).spent_on == date(2026, 12, 28)


@pytest.mark.parametrize("text", [
    "31/02/2026", "No. Ref 28/12/2026", "Reference Number\n2026-12-28",
    "Rp28.12.2026", "Total 28.12.26", "12328/12/2026123",
])
def test_not_a_date(text):
    assert read_receipt(text).spent_on is None


def test_merchant():
    assert read_receipt("Merchant:  茶\x00\ud800\x07  🍵  ").merchant == "茶 🍵"
    assert read_receipt("Toko: " + "A" * 99 + " XYZ").merchant == "A" * 99
    assert read_receipt("DANA\nBukti Pembayaran\nBERHASIL\nTotal Rp500").merchant is None
    assert read_receipt("Satu\nDua\nRp500").merchant is None


@pytest.mark.parametrize("chunk", [" ", "9", "\n", "🍵", "Rp", ".", "Total\n", "Rp1\n"])
def test_long_input(chunk):
    text = (chunk * 10000)[:10000]
    start = perf_counter()
    read_receipt(text)
    assert perf_counter() - start < 0.5


def test_private_text(caplog, capsys):
    result = read_receipt("No. Ref contoh-rahasia\nTotal Rp500")
    assert asdict(result) == {"amount": 500, "merchant": None, "spent_on": None}
    assert not caplog.records
    assert capsys.readouterr() == ("", "")


@pytest.mark.parametrize("text", [
    "Total\nNominal Rp500", "Nominal Rp500\nTotal", "Subtotal Rp500\nTotal -Rp600",
    "Total Rp500\nTotal Rp600", "Harga\nRp500", "Biaya layanan\nRp500",
    "Total Tunai\nRp500", "Merchant Number\nRp500", "Transaction ID\nRp500",
    "Nomor Referensi\nRp500", "Total: 28/12/26", "Rp500\n- Rp600",
])
def test_no_safe_amount(text):
    assert read_receipt(text).amount is None


@pytest.mark.parametrize("text", [
    "Merchant\nTotal Rp500", "Merchant: Total", "Merchant: Rp500",
    "Merchant: 28/12/2026", "Bank Biru\nStatus: Berhasil", "QRIS\nTerima kasih",
    "Tanggal Transaksi\n12:05 WIB", "Transaction successful", "Teh 2 x 2500",
    "Roti Rp9.000", "Rp" * 5000,
])
def test_not_a_merchant(text):
    assert read_receipt(text).merchant is None


@pytest.mark.parametrize("month, number", [
    ("Januari", 1), ("February", 2), ("Maret", 3), ("Apr", 4), ("Mei", 5),
    ("Jun", 6), ("Juli", 7), ("Agustus", 8), ("Sep", 9), ("Oktober", 10),
    ("November", 11), ("Des", 12),
])
def test_month_names(month, number):
    assert read_receipt(f"1 {month} 2026").spent_on == date(2026, number, 1)


def test_incomplete_columns_do_not_save_an_admin_fee():
    assert read_receipt("Total\nBiaya admin\nRp500").amount is None


def test_shop_name_in_value_column():
    result = read_receipt("Merchant\nTotal\nAdmin\nToko Langit\nRp20000\nRp500")
    assert result.merchant == "Toko Langit"
    assert result.amount == 20000


def test_ignore_item_without_hiding_next_amount():
    assert read_receipt("2x Roti Rp500\nRp1000").amount == 1000


@pytest.mark.parametrize("label", [
    "Sisa saldo", "Saldo kamu", "Potongan diskon", "Voucher", "Uang kembali",
    "Uang tunai", "Biaya layanan", "Ongkir", "Service fee", "Your balance",
    "Bonus cashback", "Jumlah poin", "Nilai pajak", "Tambahan tip", "Kode referensi",
    "Detail kartu", "Kode NMID", "Harga item", "Sisa saldo 2", "Biaya ongkir", "Info waktu", "Info tanggal",
])
def test_excluded_words_anywhere(label):
    for separator in (" ", "\n"):
        text = f"{label}{separator}Rp90.000\nSukses"
        assert read_receipt(text).amount is None
        assert read_receipt("Rp18.000\n" + text).amount == 18000


def test_exclusions_keep_valid_amounts():
    text = "Rp 18.000\nPembayaran Berhasil\nKOPI UJI\nSaldo kamu Rp 150.000"
    assert read_receipt(text).amount == 18000
    for total in ("Total Rp18.000", "Total\nRp18.000"):
        assert read_receipt("Metode pembayaran saldo\n" + total).amount == 18000
    assert read_receipt("KOPI TIPIS\nRp18.000").amount == 18000
    assert read_receipt("TOKO HEMATKU\nRp18.000").amount == 18000


@pytest.mark.parametrize("text", [
    "Kamu hemat\nRp4.000", "Limit harian\nRp5.000.000", "Promo\nRp10.000",
])
def test_savings_limits_and_promotions_are_not_payments(text):
    assert read_receipt(text).amount is None
    assert read_receipt(text + "\nTotal Rp18.000").amount == 18000


@pytest.mark.parametrize("text, name", [
    ("TOKO UJI", "TOKO UJI"), ("TOKO BUKU CONTOH", "TOKO BUKU CONTOH"),
    ("Toko: UJI", "UJI"), ("Toko : UJI", "UJI"), ("Toko\nUJI", "UJI"),
    ("WARUNG BAYAR SEIKHLASNYA", "WARUNG BAYAR SEIKHLASNYA"),
    ("Bayar\nRp30.000\nMetode Pembayaran\nSaldo Uji\nWARUNG X", "WARUNG X"),
])
def test_shop_names(text, name):
    assert read_receipt(text).merchant == name


@pytest.mark.parametrize("action", [
    "Bayar", "Dibayar", "Detail", "Rincian", "Metode", "Sumber dana", "Sisa saldo",
    "Selesai", "Bagikan", "Kembali", "Unduh", "Simpan", "Lanjutkan",
])
def test_action_is_not_a_merchant(action):
    assert read_receipt(action).merchant is None


def test_reference_value_is_not_a_shop():
    assert read_receipt("No Ref\nABCXYZ").merchant is None


def test_exclusions_after_currency():
    assert read_receipt("Rp18.000\nRp90.000 sisa saldo").amount == 18000
