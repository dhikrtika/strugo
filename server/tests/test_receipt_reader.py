from dataclasses import asdict
from datetime import date
from time import perf_counter

import pytest

from receipt_reader import read_receipt


# Older examples with a price alone must open the form until we add proof.
def read_pair(text):
    if text.endswith("\nLunas"):
        assert read_receipt(text.removesuffix("\nLunas")).amount is None
    return read_receipt(text)


@pytest.mark.parametrize("text, amount, merchant, day", [
    ("PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\n"
     "Total Rp25.000\nBiaya admin Rp0\nNo. Ref 000000123456", 25000, "WARUNG BU SARI", 28),
    ("GoPay\nPembayaran berhasil\nRp18.500\nDibayar ke Kedai Awan\n2 Des 2026",
     18500, "Kedai Awan", 2),
    ("Bank Biru\nPenerima: Studio Pagi\nNominal Rp90.000\nBiaya Admin Rp500\n"
     "Total Pembayaran Rp90.500\n03/12/26\nLunas", 90500, "Studio Pagi", 3),
    ("KIOS PAPAN\n04-12-2026\n2 x Pena Rp4.000\nSubtotal 8.000\n"
     "Pajak 800\nGrand Total 8.800\nTunai 10.000\nKembali 1.200", 8800, "KIOS PAPAN", 4),
    ("Toko\nBunga Laut\nTotal Bayar\n17.000\nTanggal\n05.12.2026\nLunas", 17000, "Bunga Laut", 5),
    ("Merchant\nTanggal\nNominal\nAdmin\nTotal\nPasar Pita\n2026-12-06\n"
     "Rp7.000\nRp100\nRp7.100\nLunas", 7100, "Pasar Pita", 6),
    ("Payment successful\nMerchant: Tea Cloud\nDate: 7 December 2026\n"
     "Total paid: IDR 31,000.00", 31000, "Tea Cloud", 7),
    ("BCA mobile\nQRIS\nTransaksi Sukses\n08/12/2026\nRp500", 500, None, 8),
    ("Kepada: Bakmi 88\nNominal: Rp12.000\nLunas", 12000, "Bakmi 88", None),
])
def test_layouts(text, amount, merchant, day):
    result = read_pair(text)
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
    assert read_receipt(text).amount is None
    assert read_receipt("Sukses\n" + text).amount == expected


@pytest.mark.parametrize("value", [
    "Rp0", "1000000001", "Rp25.00.0", "Rp25,000.50", "Rp25.000,01",
    "-Rp500", "Rp-500", "- 500", "Rp1,234.567", "Rp25.000.00", "500" * 3330,
])
def test_invalid_money(value):
    assert read_receipt("Total " + value).amount is None
    assert read_receipt("Lunas\nTotal " + value).amount is None


@pytest.mark.parametrize("label", [
    "Biaya admin", "No. Ref", "ID Transaksi", "Telepon", "No Kartu", "NMID",
    "Tanggal", "Waktu", "Saldo", "Diskon", "Cashback", "Poin", "Pajak", "Tip",
    "Tunai", "Kembali", "Harga satuan", "Tax", "Balance", "Change", "Total Diskon",
])
def test_excluded_fields(label):
    for separator in (": ", "\n"):
        assert read_receipt(label + separator + "Rp9.000").amount is None


@pytest.mark.parametrize("text, expected", [
    ("Subtotal Rp5.000\nTotal Rp6.000\nLunas", 6000),
    ("Nominal 7000\nTotal Bayar 8000\nLunas", 8000),
    ("Nominal 7000\nTotal Rp0", None),
    ("Total Rp500\nGrand Total Rp600", None),
    ("Rp500\nRp600", None), ("Nominal 500\nNominal 600", None),
    ("Rp500\nRp500", None), ("Sukses\nRp500\nRp500", None),
    ("Total 500\nTotal Rp500\nLunas", 500),
    ("Es teh Rp500", None), ("1 x Roti\nRp500", None), ("25000", None),
])
def test_amount_choice(text, expected):
    assert read_pair(text).amount == expected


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
    assert perf_counter() - start < 0.2


def test_private_text(caplog, capsys):
    text = "No. Ref contoh-rahasia\nTotal Rp500\nLunas"
    assert not read_pair(text).is_clear
    assert not read_pair("Bukti Pembayaran\n" + text).is_clear
    result = read_pair("Bukti Pembayaran QRIS\n" + text)
    assert asdict(result) == {"amount": 500, "merchant": None, "spent_on": None, "is_clear": True}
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
    assert read_receipt("Lunas\n" + text).amount is None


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
    assert result.amount is None
    text = "Merchant\nTotal\nAdmin\nToko Langit\nRp20000\nRp500\nLunas"
    assert read_receipt(text).amount is None
    assert read_receipt(text + "\nQRIS Rp20000").amount == 20000


def test_ignore_item_without_hiding_next_amount():
    text = "2x Roti Rp500\nRp1000"
    assert read_receipt(text).amount is None
    assert read_receipt("Sukses\n" + text).amount == 1000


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
        if label in ("Potongan diskon", "Voucher", "Biaya layanan", "Ongkir", "Service fee",
                     "Nilai pajak", "Tambahan tip", "Biaya ongkir"):
            assert read_receipt("Rp18.000\n" + text).amount is None
            assert read_receipt(text + "\nQRIS Rp18.000").amount == 18000
        else:
            assert read_receipt("Rp18.000\n" + text).amount == 18000


def test_exclusions_keep_valid_amounts():
    text = "Rp 18.000\nPembayaran Berhasil\nKOPI UJI\nSaldo kamu Rp 150.000"
    assert read_receipt(text).amount == 18000
    for total in ("Total Rp18.000", "Total\nRp18.000"):
        assert read_pair("Metode pembayaran saldo\n" + total + "\nLunas").amount == 18000
    for shop in ("KOPI TIPIS", "TOKO HEMATKU"):
        text = shop + "\nRp18.000"
        assert read_receipt(text).amount is None
        assert read_receipt("Sukses\n" + text).amount == 18000


@pytest.mark.parametrize("text", [
    "Kamu hemat\nRp4.000", "Limit harian\nRp5.000.000", "Promo\nRp10.000",
])
def test_savings_limits_and_promotions_are_not_payments(text):
    assert read_receipt(text).amount is None
    assert read_pair(text + "\nTotal Rp18.000\nLunas").amount == 18000


@pytest.mark.parametrize("text, name", [
    ("TOKO UJI", "TOKO UJI"), ("TOKO BUKU CONTOH", "TOKO BUKU CONTOH"),
    ("Toko: UJI", "UJI"), ("Toko : UJI", "UJI"), ("Toko\nUJI", "UJI"),
    ("WARUNG BAYAR SEIKHLASNYA", "WARUNG BAYAR SEIKHLASNYA"),
    ("Bayar\nRp30.000\nMetode Pembayaran\nSaldo Uji\nWARUNG X", None),
    ("Bayar\nRp30.000\nMetode Pembayaran\nSaldo Uji\nKe\nWARUNG X", "WARUNG X"),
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
    text = "Rp18.000\nRp90.000 sisa saldo"
    assert read_receipt(text).amount is None
    assert read_receipt("Sukses\n" + text).amount == 18000


# Reconstructed from the user report. Date fallback belongs to the API.
@pytest.mark.parametrize("text, amount, merchant, day", [
    ("GoPay\nPembayaran QRIS berhasil\nWarung Nasi Padang Sederhana\n"
     "Metode Pembayaran: GoPay\nTotal Rp22.000\n29 Des 2026",
     22000, "Warung Nasi Padang Sederhana", 29),
    ("OVO\nMerchant: Kopi Kenangan Kampus\nPoin 50\nDiskon 3000\nSaldo Rp40000\n"
     "Total Rp20000\n28 Des 2026\nLunas", 20000, "Kopi Kenangan Kampus", 28),
    ("DANA\nPenerima: Ayam Geprek Mas Budi\nNominal Rp19.000\nBiaya Admin Rp500\n"
     "Total Dibayar Rp19.500\nSaldo Rp80.000\n27/12/26", 19500, "Ayam Geprek Mas Budi", 27),
    ("ShopeePay\nMerchant: Mie Gacoan Margonda\nVoucher 5000\nKoin 100\n"
     "Total Rp28000\n26/12/26\nLunas", 28000, "Mie Gacoan Margonda", 26),
    ("m-BCA\nBeneficiary: BAKSO PAK KUMIS\nAmount IDR 25,000.00\n25/12/26\nLunas",
     25000, "BAKSO PAK KUMIS", 25),
    ("Livin' Mandiri\nPenerima KANTIN TEKNIK UI\nBiaya Rp500\n"
     "Total Transaksi Rp15.500\n24/12/26\nLunas", 15500, "KANTIN TEKNIK UI", 24),
    ("BRImo\nQRIS\nMerchant: WARTEG BAHARI JAYA\nTotal Rp16000\n23/12/26\nLunas",
     16000, "WARTEG BAHARI JAYA", 23),
    ("INDOMARET POGUNG BARU\nJl. Contoh 5\n22.12.26-16:40\nDiskon 1000\n"
     "TOTAL 23.000\nTUNAI 50.000\nKembali 27.000", 23000, "INDOMARET POGUNG BARU", 22),
    ("ALFAMART DAGO ATAS\n21/12/26\nTotal Belanja 18.500\nTunai 20000\nKembali 1500",
     18500, "ALFAMART DAGO ATAS", 21),
    ("ANGKRINGAN MAS JOKO\n20/12/26\nNasi Kucing\n2 x Teh Rp3000\nTotal Rp16.000\nLunas",
     16000, "ANGKRINGAN MAS JOKO", 20),
    ("BERKAH LAUNDRY EXPRESS\nCuci Kering 3.5 kg\nTotal 24500\n19/12/26\nLunas",
     24500, "BERKAH LAUNDRY EXPRESS", 19),
    ("GoRide\nTrip summary\nService fee 1000\nVoucher 3000\nAmount paid IDR 13,000\n"
     "18 December 2026", 13000, "GoRide", 18),
    ("GrabFood\nPayment successful\nSate Taichan Senayan\nDelivery fee 5000\n"
     "Discount 2000\nTotal IDR 43,000\n17 December 2026", 43000, None, 17),
    ("SECURE PARKING\nTarif Parkir: Rp 3.000\n16/12/26\nLunas", 3000, "SECURE PARKING", 16),
    ("FOTOKOPI & PRINT ABADI\nJumlah Bayar Rp25.000\n15/12/26\nLunas",
     25000, "FOTOKOPI & PRINT ABADI", 15),
    ("Payment successful\nPaid to Kantin Fasilkom - Bu Dewi\nIDR 14,000\n14/12/26",
     14000, "Kantin Fasilkom - Bu Dewi", 14),
    ("STARBUCKS COFFEE\nLatte 42,000\nTax 4,200\nGrand Total IDR 46,200\n13/12/26\nLunas",
     46200, "STARBUCKS COFFEE", 13),
    ("WARUNG SOTO LAMONGAN\n12/12/26\nTotal Rp l5.OOO", None, "WARUNG SOTO LAMONGAN", 12),
    ("WARUNG MIE AYAM PAK NO 11/12/26 Total Rp17.500", None, None, None),
    ("Merchant\nKedai Kopi Tuku\nTotal\nRp27.000\nTanggal\n10/12/26\nLunas",
     27000, "Kedai Kopi Tuku", 10),
    ("Merchant\nTanggal\nNominal\nAdmin\nTotal\nBakmi GM Kampus\n09/12/26\n"
     "Rp31000\nRp1000\nRp32000\nLunas", 32000, "Bakmi GM Kampus", 9),
    ("Total Rp12.000\n8/12/26\nLunas", 12000, None, 8),
    ("WARUNG PECEL LELE MAS ADI\nTotal Rp21000\nLunas", 21000, "WARUNG PECEL LELE MAS ADI", None),
    ("Merchant: " + "A" * 120 + "\nTotal Rp19000\n7/12/26\nLunas", 19000, "A" * 100, 7),
    ("🧋 Boba Tea House 🍓✨\nTotal Bayar Rp26.000 😋\n6/12/26\nLunas", 26000, "🧋 Boba Tea House 🍓✨", 6),
    ("TOKO ALAT TULIS PINTAR\nTotal 33000\n31/12/26\nLunas", 33000, "TOKO ALAT TULIS PINTAR", 31),
    ("TOKO BUKU GRAMEDIA\nTotal 75000\n30/12/26\nLunas", 75000, "TOKO BUKU GRAMEDIA", 30),
    ("KEDAI MARKER_Z9Q7X_MERCH\nCatatan: MARKER_Z9Q7X_BODY\nTotal 11000\n05/12/26\nLunas",
     11000, "KEDAI MARKER_Z9Q7X_MERCH", 5),
    ("Saldo Rp500000\nNo Ref 123456", None, None, None),
    ("SeaBank\nMerchant: Mixue Ice Cream\nTotal Rp16.000,00\n3/12/26\nLunas",
     16000, "Mixue Ice Cream", 3),
    ("WARUNG MAJU\nTOTAL 23.000\nTUNAI Rp50.000\nLunas", 23000, "WARUNG MAJU", None),
    ("KEDAI KOPI\nSubtotal Rp30.000\nDiskon -Rp5.000\nBayar Rp25.000\nLunas", 25000, "KEDAI KOPI", None),
    ("WARUNG TEGAL\nNominal Rp20.000\nBiaya Admin Rp2.500", None, "WARUNG TEGAL", None),
    ("KANTIN A\nSaldo Awal Rp500.000\nTotal Pembayaran Rp15.000\nLunas", 15000, "KANTIN A", None),
    ("LAUNDRY KAMPUS\n081234567890\nTotal Rp12.000\nLunas", 12000, "LAUNDRY KAMPUS", None),
    ("KEDAI SOTO\nSubtotal Rp35000\nBiaya Admin Rp2000\nTotal Dibayar Rp37000",
     37000, "KEDAI SOTO", None),
    ("ALFAMART\nSubtotal Rp35000\nDiskon Rp3000\nTotal Belanja Rp32000\nLunas", 32000, "ALFAMART", None),
], ids=[f"R{i:02}" for i in range(1, 38)])
def test_user_receipts(text, amount, merchant, day):
    result = read_pair(text)
    assert result.amount == amount
    assert result.merchant == merchant
    assert result.spent_on == (date(2026, 12, day) if day else None)


@pytest.mark.parametrize("text, expected", [
    ("Ongkos kirim\nRp9.000", None), ("Service charge\nRp1.500", None),
    ("Batas harian\nRp2.500.000", None),
    ("Subtotal Rp27000\nDiskon Rp5000\nBayar Rp22000\nLunas", 22000),
    ("Sukses\nBatas harian\nRp9000", None), ("Berhasil\nPlafon bulanan\nRp500", None),
    ("Payment successful\nIDR 23,456", 23456),
    ("Bayar dengan QRIS\nTunai Rp50.000", None),
    ("Bayar dengan QRIS\nNominal Rp24.000\nLunas", 24000),
    ("Bayar pakai QRIS\nTotal Rp12.000\nLunas", 12000),
    ("Jumlah Rp12500\nBiaya transfer Rp0\nLunas", 12500),
    ("Paid amount IDR 21,000\nService fee IDR 500", None),
    ("Service fee IDR 500\nPaid amount IDR 21,000", 21000),
    ("Nominal 5000\nBiaya admin Rp0", None),
    ("Nominal Rp5000\nBiaya admin Rp0\nLunas", 5000), ("Jumlah 5000\nDiskon -Rp500", None),
    ("Subtotal 8000\nLunas", 8000), ("Sub total 8000\nVoucher Rp500", None),
    ("Subtotal 8000\nTax 0", None), ("Subtotal 8000\nOngkos kirim Rp500", None),
    ("Total tagihan 7000\nDibayar 6000", None), ("Total 5000\nBayar 5000\nLunas", 5000),
])
def test_payment_evidence(text, expected):
    assert read_pair(text).amount == expected


@pytest.mark.parametrize("text, expected", [
    ("Nominal\nBiaya admin\nTotal\nSisa saldo\nRp20.000\nRp500\nRp20.500\nRp80.000\nLunas", 20500),
    ("No. Ref\nTotal\nSisa saldo\n000123456\nRp25.000\nRp50.000\nLunas", 25000),
    ("Tanggal\nTotal\nSisa saldo\n28122026\nRp25.000\nRp50.000", None),
    ("Nominal\nBatas baru\nTotal\nRp500\nRp1000\nRp1500", None),
    ("Total\nAdmin\nRp500\nRp1000\nRp1500", None),
    ("Nominal\nTotal\nRp1000", None), ("Total\nTanggal\nRp7000\nRp8000", None),
    ("No. Ref\nTotal\nRp123\nRp20000", None), ("Merchant\nTotal\n1234\nRp500", None),
    ("Total\nAdmin\nRp500\nKopi", None), ("Jumlah\nBiaya admin\nRp500\nRp0\nLunas", 500),
])
def test_columns(text, expected):
    assert read_pair(text).amount == expected


@pytest.mark.parametrize("status", [
    "Pembayaran GAGAL", "Transaksi dibatalkan", "Batal", "Menunggu pembayaran",
    "Status: pending", "Payment failed", "Kedaluwarsa", "Payment expired",
    "Status: Pembayaran ditunda", "Transaksi dalam proses", "Pembayaran tertunda",
    "Gagal karena saldo tidak cukup", "Transaction canceled", "Status transaksi\nDibatalkan", "QRIS ditolak",
])
def test_unsuccessful(status):
    assert read_receipt(status + "\nTotal Rp22000").amount is None
    assert read_receipt("Lunas\n" + status + "\nTotal Rp22000").amount is None


@pytest.mark.parametrize("name", ["Warung Gagal Diet", "Kedai Pending", "Batal Lapar"])
def test_status_in_name_or_advice(name):
    # Status words in shop names now open the form instead of bypassing failure checks.
    text = f"Pembayaran berhasil\n{name}\nTotal Rp500\nJika transaksi gagal, hubungi kami"
    result = read_receipt(text)
    assert result.is_clear is False
    assert result.merchant == (None if name == "Batal Lapar" else name)


@pytest.mark.parametrize("line, total, amount", [
    ("Berlaku hingga 12/10/2026", "Rp25.000", 25000),
    ("Kode referensi: 03/12/2024", "Rp23000", 23000),
    ("Promo 02/02/2025", "Rp9000", 9000), ("Due date: 1/12/26", "Rp6500", 6500),
    ("Jatuh tempo\n12/10/26", "Rp7200", 7200), ("Expiry date\n22/12/26", "Rp900", 900),
])
def test_unrelated_dates(line, total, amount):
    result = read_pair(line + "\nTotal " + total + "\nLunas")
    assert result.spent_on is None
    assert result.amount == amount
    assert read_receipt(line + "\nTanggal transaksi: 28/12/26").spent_on == date(2026, 12, 28)


def test_date_conflict():
    assert read_receipt("Tanggal 1/12/26\nTransaction date: 2/12/26").spent_on == date(2026, 12, 2)
    assert read_receipt("Tanggal transaksi 1/12/26\nTransaction date: 2/12/26").spent_on is None


@pytest.mark.parametrize("line", [
    "Catatan: AUDIT-NOTE-XYZ", "Dari: Contoh", "Pesan: Rahasia", "Alamat: Rumah",
    "Memo untuk teman", "Nama pengirim Budi", "Keterangan transfer",
    "Catatan\nRahasia", "Sender: Rahasia", "Tambahan: Rahasia", "Kunci = Rahasia",
    "Jl. Contoh 12", "+62 812 1234 5678", "Nasi Goreng 12.000", "2 x Teh",
    "Merchant: Catatan: Rahasia", "Satu\nDua", "Jika transaksi gagal, hubungi kami",
])
def test_private_or_unclear_name(line):
    assert read_receipt(line + "\nTotal Rp25000").merchant is None


@pytest.mark.parametrize("text, expected", [
    ("Kios Awan\nTotal tagihan: Rp42.300\nTunai 50000\nKembalian 7700", 42300),
    ("Kafe Embun\nSubtotal 8100\nPPN 810\nDibayar 8910", 8910),
    ("Buku Pelangi\nGrand Total IDR 101,000.00\nPaid with card", 101000),
    ("Studio Layar\nJumlah 34000\nAdmin fee IDR 0.00", None),
    ("Transfer berhasil\nKe: Kue Senja\nIDR 8,001", 8001),
    ("Saldo akhir 10000\nBayar QRIS\nTotal transaksi Rp90.000\nLunas", 90000),
    ("Warung Kopi\nJumlah bayar\nRp 6.700,00\nLunas", 6700),
    ("Kupon 1000\nNominal 16000\nPayment total IDR 15,000\nLunas", 15000),
    ("Nama toko\nTanggal\nTotal\nBuku Kecil\n21 Nov 26\nRp32.500\nLunas", 32500),
    ("Nominal\nFee\nAmount paid\nBalance\n12000\n500\n12500\n67500", 12500),
    ("Transaction ID\nTotal\nAB-098\nRp44.500\nLunas", 44500),
    ("Metode Pembayaran: Kartu\nSub total Rp88.100\nLunas", 88100),
    ("Status: Berhasil\nTanggal: 2026-08-01\nRp2.750", 2750),
    ("Toko Gagal Fokus\nPembayaran sukses\nTotal bayar 14444", None),
    ("Jumlah 50000\nPotongan member -5000", None),
    ("Subtotal 66000\nShipping cost 4000", None),
    ("Payment successful\nDaily reward\nIDR 20,000", None),
    ("Rp80.000\nBukti transfer", None),
    ("Bayar dengan kartu\nCash Rp100.000\nChange Rp40.000", None),
    ("Status: Kadaluarsa\nTotal Rp92.000", None),
    ("Transaksi diproses\nJumlah bayar 13000", None),
    ("Total\nAdmin\nRp8900\n500\n11/12/26", None),
    ("No Ref\nTotal\nRp25000\nRp5100", None),
    ("Total\nKode unik\nSisa saldo\n30000\n99\n90000", None),
    ("Total belanja 16900\nTotal pembayaran 17000", None),
    ("Studio Layar\nJumlah Rp34000\nAdmin fee IDR 0.00\nLunas", 34000),
], ids=[f"new-{i:02}" for i in range(1, 27)])
def test_new_receipts(text, expected):
    assert read_pair(text).amount == expected


@pytest.mark.parametrize("heading", [
    "Masa berlaku", "Tanggal kedaluwarsa", "Tanggal jatuh tempo", "Tanggal promo",
    "Kode transaksi", "Reference number", "Valid until",
])
def test_split_unrelated_date(heading):
    result = read_pair(f"{heading}\n01/03/26\nTotal Rp8200\nLunas")
    assert result.spent_on is None
    assert result.amount == 8200


@pytest.mark.parametrize("line", [
    "Status pembayaran: Belum berhasil", "Pembayaran gagal ❌",
    "Transaction declined", "Sedang diproses", "Payment is pending",
    "Status transaksi: Dibatalkan oleh pengguna", "Transaksi tidak sukses",
    "Gagal karena saldo tidak cukup",
])
def test_failed_status_overrides_success(line):
    assert read_receipt(f"Berhasil\nTotal Rp7000\n{line}").amount is None


@pytest.mark.parametrize("text", [
    "No. Ref\nTotal\n2026-12-28\nRp15000",
    "Total\nMerchant\nRp5000\nRoti 2 x 2500",
    "Total\nNama toko\nRp15000\nPesan: Rahasia",
    "Nominal 50000\nService charge 2000", "Subtotal 8000\nPPN 11%",
    "Sukses\nBiaya baru\nRp500", "Pembayaran berhasil\nPlafon\nRp80000",
    "Transfer berhasil\nRp5000\nRp7000", "Saldo awal Rp5000\nBerhasil",
])
def test_no_proven_total(text):
    assert read_receipt(text).amount is None
    assert read_receipt("Lunas\n" + text).amount is None


@pytest.mark.parametrize("text, name", [
    ("Ke\nRumah Pagi\nJumlah Rp2000", "Rumah Pagi"),
    ("Sukses\nWarung Pagi\nPenerima: Rumah Senja\nTotal Rp8000", "Rumah Senja"),
    ("KEDAI BUKU\nBuku Tulis\nPensil 2 x 2000\nTotal Rp8000", "KEDAI BUKU"),
    ("Nasi Putih 1 porsi\nTotal Rp4000", None),
    ("Alamat pengiriman\nWarung Rahasia\nTotal Rp4000", None),
    ("Status: sukses\nPesan\nKedai Rahasia\nTotal Rp8000", None),
    ("Catatan transaksi: tidak untuk disimpan\nTotal Rp1000", None),
])
def test_name_position(text, name):
    assert read_receipt(text).merchant == name


@pytest.mark.parametrize("line", [
    "Pembayaran Anda gagal", "Transaksi tidak berhasil diproses", "Maaf, pembayaran gagal.",
    "Pembayaran Anda tidak berhasil", "Tidak berhasil",
])
def test_failure_in_a_sentence(line):
    assert read_receipt(line + "\nTotal Rp12.000").amount is None
    assert read_receipt("Lunas\n" + line + "\nTotal Rp12.000").amount is None


@pytest.mark.parametrize("line", [
    "Maaf, transaksi QRIS kamu GAGAL!", "Dana belum berhasil dikirim.",
    "Pembayaran ini dibatalkan otomatis.", "Pesanan batal atas permintaan pelanggan.",
    "Kami masih menunggu pembayaran Anda", "Status pesanan masih tertunda",
    "Transaksi sedang dalam proses verifikasi", "Permintaan transfer ditolak bank",
    "Kode pembayaran sudah kedaluwarsa", "Your transfer failed. Please retry.",
    "Payment pending approval", "Your transaction has been cancelled.",
])
def test_new_failure_wordings(line):
    assert read_receipt("Total Rp19.750\n" + line).amount is None
    assert read_receipt("Lunas\n" + "Total Rp19.750\n" + line).amount is None


@pytest.mark.parametrize("line", [
    "Jika pembayaran gagal, hubungi kami", "Hubungi kami apabila transaksi gagal",
    "Bila pembayaran dibatalkan, cek saldo", "Coba lagi kalau transaksi gagal",
    "Call us if payment failed", "KEDAI TIDAKGAGAL", "Warung Pendingin",
    "Jika transaksi ditolak, periksa saldo", "Apabila pembayaran masih tertunda, cek riwayat",
    "If your payment is rejected, call us",
])
def test_help_and_word_boundaries(line):
    assert read_pair(line + "\nTotal Rp12.000\nLunas").amount == 12000


def test_help_is_not_a_status_or_a_name():
    result = read_pair("Hubungi kami bila pembayaran gagal\nTotal Rp12.000\nLunas")
    assert result.amount == 12000
    assert result.merchant is None


def test_explicit_success_with_shop_name():
    # Status words in shop names now open the form instead of bypassing failure checks.
    result = read_receipt("WARUNG GAGAL MOVE ON\nTotal Rp12.000\nPembayaran berhasil")
    assert result.is_clear is False
    assert result.merchant == "WARUNG GAGAL MOVE ON"
    assert read_receipt("Transaksi berhasil diproses\nTotal Rp12.000").amount == 12000
    assert read_receipt("Pembayaran berhasil\nTidak berhasil\nTotal Rp12.000").amount is None


@pytest.mark.parametrize("count", [
    "Total Item 3", "Total: 3 item", "Total Qty: 3", "Total: 3 QTY", "Total items = 3",
])
def test_item_count_is_not_a_total(count):
    assert read_pair(count + "\nTotal Bayar Rp45.000\nLunas").amount == 45000
    assert read_pair(count + "\nTotal Bayar: Rp45.000\nLunas").amount == 45000
    assert read_receipt(count).amount is None


def test_unreadable_total_still_blocks_subtotal():
    assert read_receipt("Total Rp25.O00\nSubtotal Rp20.000").amount is None


@pytest.mark.parametrize("label", ["Jumlah", "Amount", "Nominal", "Jumlah pembayaran"])
def test_money_needs_evidence(label):
    for separator in (" ", ": ", " = ", "\n"):
        assert read_receipt(f"{label}{separator}3\nHarga satuan Rp12000").amount is None
        assert read_receipt(f"{label}{separator}3\nAdmin Rp0").amount is None
        assert read_receipt(f"{label}{separator}12000").amount is None
        expected = None if label.startswith("Jumlah") else 12000
        assert read_pair(f"{label}{separator}12.000\nLunas").amount == expected
        assert read_pair(f"{label}{separator}Rp3\nLunas").amount == 3


@pytest.mark.parametrize("text, expected", [
    ("Jumlah 3\nHarga satuan Rp12000\nQRIS Rp36000", 36000),
    ("Total belanja Rp42000\nDiskon Rp4000\nQRIS Rp38000", 38000),
    ("Total 42.000\nVoucher spesial -Rp4000", None),
    ("Total transaksi Rp42000\nBiaya penanganan: 1500", None),
    ("Total\n42.000\nDiskon\n4.000\nBayar\n38.000\nLunas", 38000),
    ("Total 42.000\nDiskon Rp0\nLunas", 42000),
    ("Total 14.000\nTunai 20.000\nKembali 6.000", 14000),
    ("Total 42.000\nQRIS Rp20.000\nDebit Rp22.000", 42000),
    ("Total 42.000\nMetode pembayaran: QRIS\nLunas", 42000),
    ("Total 42.000\nQRIS\nTransaksi berhasil", 42000),
])
def test_final_payment(text, expected):
    assert read_pair(text).amount == expected


@pytest.mark.parametrize("tender", ["QRIS", "Debit", "Bayar", "Kartu debit", "Bayar via QRIS"])
def test_different_payment_blocks_earlier_total(tender):
    for separator in (" ", ": ", " = ", "\n"):
        result = read_receipt(f"Total Rp42.000\n{tender}{separator}Rp38.000")
        assert result.amount in (None, 38000)


@pytest.mark.parametrize("line", [
    "Pembayaran gagal. Jika saldo terpotong, hubungi kami",
    "Transaksi gagal, jika perlu coba lagi", "Jika perlu, pembayaran gagal",
    "If payment failed, call us. Payment declined", "Belum bayar", "Belum lunas",
    "Status: Belum dibayarkan", "Menunggu pembayaran", "Unpaid", "Payment not yet paid",
    "Status pembayaran belum selesai", "Pembayaran belum dikonfirmasi",
])
def test_unpaid_or_failed_even_with_advice(line):
    assert read_receipt(f"Sukses\n{line}\nTotal Rp17.400").amount is None


def test_help_on_a_successful_receipt():
    text = "Pembayaran berhasil\nJika transaksi gagal, hubungi kami\nTotal Rp17.400"
    assert read_receipt(text).amount == 17400


@pytest.mark.parametrize("label", [
    "Nama pelanggan", "Customer name", "Payer", "Pemesan", "Atas nama", "a.n.",
    "Akun", "Rekening", "Member", "Kasir", "Pembeli", "Pemilik akun", "Nama nasabah",
])
def test_person_labels_never_supply_a_merchant(label):
    for separator in (": ", " - ", " = ", " — ", "\n"):
        for prefix in ("", "Sukses\n", "Merchant: "):
            text = f"{prefix}{label}{separator}Kedai Rahasia\nTotal Rp19.300"
            assert read_receipt(text).merchant is None


@pytest.mark.parametrize("line", [
    "uji@example.invalid", "Kopi uji@example.invalid", "Kopi 0812-3456-7890 (Uji)",
    "Kopi 1234 5678 9000 cabang", "Kopi +62 (812) 0000 0000", "Kopi ****1234",
    "Grab", "GrabFood", "Gojek", "GoPay", "ShopeePay", "OVO",
])
def test_contact_details_and_apps_are_not_names(line):
    for prefix in ("", "Pembayaran sukses\n", "Merchant: "):
        assert read_receipt(f"{prefix}{line}\nTotal Rp19.300").merchant is None


@pytest.mark.parametrize("text, expected", [
    ("Grab\nMerchant: Kedai Mawar", "Kedai Mawar"),
    ("Gojek\nKedai Tanpa Label", None), ("Total Rp12.000\nKopi Rahasia", None),
    ("Keterangan baru\nKedai Rahasia", None), ("Pesan:\nKantin Rahasia", None),
    ("Kantin Fasilkom - Bu Dewi", "Kantin Fasilkom - Bu Dewi"),
    ("PERTAMINA SPBU 34-16401", "PERTAMINA SPBU 34-16401"),
    ("Sukses\nPERTAMINA SPBU 34-16401", "PERTAMINA SPBU 34-16401"),
])
def test_merchant_evidence(text, expected):
    assert read_receipt(text).merchant == expected


@pytest.mark.parametrize("heading", [
    "Batas pembayaran", "Voucher berlaku sampai", "Voucher", "Tanggal pengiriman",
    "Pengambilan barang", "Jadwal berikutnya", "Payment deadline", "Pesan:", "Pesan",
    "Waktu kedatangan", "Tanggal jatuh tempo", "Diskon berakhir", "Kode booking",
])
def test_only_transaction_headings_can_introduce_dates(heading):
    result = read_pair(f"{heading}\n04/09/2026\nTotal Rp18.700\nLunas")
    amount = None if heading in ("Batas pembayaran", "Payment deadline") else 18700
    assert (result.amount, result.spent_on) == (amount, None)
    assert not result.is_clear


@pytest.mark.parametrize("text, day", [
    ("27 Desember 2026 • 19:05", 27), ("13 Dec 2026 10:20 AM", 13),
    ("22.12.26-16:40 2.0.15", 22), ("Tgl: 19 Des 2026", 19),
    ("Pesan: Semangat belajar\n26 Des 2026", 26), ("Waktu transaksi\n26 Des 2026", 26),
])
def test_transaction_date_formats(text, day):
    assert read_receipt(text).spent_on == date(2026, 12, day)


def test_date_after_complete_columns():
    text = "Merchant: Warmindo Burjo Mba Yanti\nNominal\nBiaya Admin\nTotal\nRp14.000\nRp1.000\nRp15.000"
    result = read_pair(text + "\n23 Des 2026\nLunas")
    assert (result.amount, result.spent_on) == (15000, date(2026, 12, 23))
    assert read_receipt(text + "\nRp9.000").amount is None
    assert read_receipt(text + "\nRp9.000\nQRIS Rp15.000").amount is None


@pytest.mark.parametrize("line", [
    "Batal pembayaran", "Transaksi batal. Bila ragu, cek aplikasi",
    "Belum terbayar", "Belum melunasi pembayaran", "Payment not completed",
    "Pembayaran masih belum tuntas", "Tagihan belum dibayar penuh",
])
def test_negative_status_beats_success(line):
    assert read_receipt(f"Berhasil\nTotal Rp42.000\n{line}").amount is None


@pytest.mark.parametrize("line", [
    "Potongan musiman — Rp2.000", "Ongkos bungkus Rp2.000", "Subsidi: Rp2.000",
    "Urunan khusus\nRp2.000", "Dompet lokal: Rp40.000", "QRIS - Rp40.000",
    "Diskon\nRp2.000", "Biaya kecil = 2.000",
])
def test_more_money_after_total_needs_explanation(line):
    assert read_receipt(f"Total belanja Rp42.000\n{line}").amount is None
    assert read_receipt("Lunas\n" + f"Total belanja Rp42.000\n{line}").amount is None


@pytest.mark.parametrize("line", [
    "Pendaftar — PINUSUJI", "Pengaju – PINUSUJI", "Kartu milik: PINUSUJI",
    "Nama lengkap - PINUSUJI", "Kedai Nina (a.n. PINUSUJI)", "0812 0000 0000 PINUSUJI",
    "Kopi xxxxx-1234", "Penanggung jawab = PINUSUJI",
])
def test_non_shop_details_are_not_merchants(line):
    assert read_receipt(f"Sukses\n{line}\nTotal Rp2.000").merchant is None


@pytest.mark.parametrize("chunk", ["X", "A\n", "1-", "Sukses\n"])
def test_long_names_and_masks(chunk):
    text = (chunk * 10000)[:10000]
    start = perf_counter()
    read_receipt(text)
    assert perf_counter() - start < 0.2


@pytest.mark.parametrize("label", ["Nominal", "Subtotal", "Total"])
def test_unknown_payment_blocks_any_earlier_amount(label):
    for separator in (" ", ": ", " = ", "\n"):
        text = f"{label}: Rp42.000\nDompet permai{separator}Rp38.000"
        assert read_receipt(text).amount is None
        assert read_receipt("Lunas\n" + text).amount is None


@pytest.mark.parametrize("text", [
    "Total\nDiskon\nRp42.000\nRp4.000",
    "Total belanja\nBiaya layanan\nRp42.000\nRp4.000",
    "Total 42.000\nBayar 50.000\nKembali 8.000",
    "Total Rp42.000\nQRIS Rp4.000\nTunai Rp38.000",
    "Total Rp42.000\nDebit Rp5.000\nBayar Rp37.000",
])
def test_uncertain_breakdown_is_not_a_final_payment(text):
    assert read_receipt(text).amount is None
    assert read_receipt("Lunas\n" + text).amount is None


@pytest.mark.parametrize("line", [
    "Jika butuh bantuan, telepon kami — transaksi gagal",
    "Bila perlu hubungi kami: belum lunas", "If needed call us | payment failed",
    "Status: Unsuccessful. If necessary, try again",
])
def test_help_cannot_hide_a_new_clause(line):
    assert read_receipt(f"{line}\nTotal Rp7.000").amount is None
    assert read_receipt("Lunas\n" + f"{line}\nTotal Rp7.000").amount is None


@pytest.mark.parametrize("heading", [
    "Pesan tanpa nilai:", "Pesan:", "Tanggal promo", "Pesan -", "Masa berlaku voucher",
    "Tanggal kedaluwarsa:", "Tanggal akhir promo", "Batas penukaran voucher",
])
def test_empty_heading_after_payment_cannot_claim_date(heading):
    assert read_receipt(f"Total Rp20.000\n{heading}\n26 Des 2026").spent_on is None


@pytest.mark.parametrize("name", [
    "LinkAja", "ShopeeFood", "GrabPay", "A. N. PINUSUJI", "Kopi +62-812-000-123",
    "Nama pemesan–PINUSUJI", "Kedai 1234-****-5678",
])
def test_private_and_platform_variations(name):
    assert read_receipt(f"Sukses\n{name}\nTotal Rp2.000").merchant is None


@pytest.mark.parametrize("line", [
    "Kedai Uji. Transaksi gagal.", "Warung Uji - pembayaran belum lunas",
    "Kopi Uji | Payment pending", "Kios Uji, dibatalkan oleh pelanggan",
])
def test_shop_cannot_hide_payment_status(line):
    assert read_receipt(f"Sukses\n{line}\nTotal Rp1.000").amount is None


def test_unlabelled_price_before_discount_is_not_payment():
    assert read_receipt("Berhasil\nKedai Uji\nRp38.000\nDiskon Rp4.000").amount is None


# A price or a payment method alone does not show that money changed hands.
@pytest.mark.parametrize("text", [
    "GrabFood\nMerchant Roti Biru\nHarga makanan Rp16.000\nBiaya layanan Rp2.800\n"
    "Total Rp18.800\nMetode pembayaran OVO",
    "Studio Jahit\nJumlah 52500\nAdmin fee IDR 0.00",
    "ShopeeFood\nNama Merchant: Kedai Oren\nTotal pembayaran Rp21.900\nSumber dana ShopeePay",
    "Nominal Rp57.000\nMetode pembayaran\nSaldo GoPay\nWarung Bening",
    "Kios Kopi\nTotal Rp500\nBiaya layanan Rp0\nQRIS",
    "Silakan lakukan pembayaran sebelum 20:30 WIB\nTotal tagihan Rp140.000",
    "Pesanan dibuat\nHarap bayar sebelum 23:59\nTotal Rp31.000\nKode pembayaran: 8123",
    "Jika pembayaran berhasil, simpan bukti\nTotal 5000",
    "Jika pembayaran\nBerhasil\nTotal 5000",
    "Kartu **** 1234\nTotal Rp5000", "Kartu 1234 5678\nTotal Rp5000",
])
def test_no_payment_proof(text):
    assert read_receipt(text).amount is None


@pytest.mark.parametrize("status", [
    "Tidak terbayar", "Pembayaran\nTidak\nBerhasil", "Status: Tidak\nberhasil",
    "Tidak\nSukses", "Not\nApproved", "Belum\nLunas", "Payment\nNot\nPaid",
    "Pembayaran VOID", "Pembayaran ditangguhkan", "Payment required\nPay now",
    "Transaksi time out\nSilakan ulangi pembayaran", "TRANSACTION DENIED\nPLEASE TRY AGAIN",
    "Jika saldo terpotong hubungi kami Transaksi gagal", "If needed call us Payment failed",
    "Jika gagal hubungi kami Pembayaran belum lunas", "Jika perlu hubungi kami pembayaran gagal",
    "Menanti pembayaran", "Selesaikan pembayaran dalam 14:59", "Status: Perlu dibayar",
    "Silakan lakukan pembayaran sebelum 20:30 WIB", "Harap bayar sebelum 23:59",
    "Kedai Pagi Tidak Berhasil", "Kopi Utara Status Pending", "Payment\nrequired",
    "Transaksi masih berjalan", "Status: deferred", "Status: perlu pembayaran",
    "Tanggal kadaluarsa. Pembayaran gagal", "Kios Melati GAGAL", "Batal otomatis",
    "Kedai Uji menunggu", "Rejected", "Silakan bayar", "Pembayaran dalam verifikasi",
    "Tagihan masih terbuka",
    "Batal transfer", "Batal pesanan", "Batal Pesanan", "Batal Transfer",
])
def test_open_or_negative_status_overrides_payment(status):
    assert read_receipt(f"Berhasil\n{status}\nQRIS Rp17.200").amount is None


@pytest.mark.parametrize("status", [
    "Refund berhasil", "Pengembalian\ndana", "Reversal", "Void", "Top Up", "Top-up",
    "Isi saldo", "Dana masuk", "Transfer masuk", "Diterima dari", "Uang masuk",
])
def test_not_an_expense(status):
    assert read_receipt(f"{status}\nTotal dibayar Rp22.000").amount is None


@pytest.mark.parametrize("text, amount, merchant", [
    ("Transaksi Berhasil\nWARUNG NASI UJI\nTotal Transaksi Rp15.500\nTop up saldo kamu sekarang!",
     15500, "WARUNG NASI UJI"),
    ("Pembayaran Berhasil\nTOKO UJI\nTotal Rp12.000\nCek promo top up GoPay", 12000, "TOKO UJI"),
    ("Kedai Embun\nDebit Rp18.000\nIsi ulang saldo kamu di sini", 18000, "Kedai Embun"),
    ("Kedai Embun\nDebit Rp18.000\nYuk isi saldo lewat aplikasi", 18000, "Kedai Embun"),
    ("Kedai Embun\nDebit Rp18.000\nLihat promo top-up", 18000, "Kedai Embun"),
    ("Kedai Embun\nDebit Rp18.000\nYuk isi saldo", 18000, "Kedai Embun"),
    ("Kedai Embun\nDebit Rp18.000\nDapatkan bonus saat top up", 18000, "Kedai Embun"),
])
def test_top_up_advert_after_purchase(text, amount, merchant):
    # Top-up wordings anywhere now open the form so real top-ups are never saved.
    receipt = read_receipt(text)
    assert receipt.is_clear is False
    assert receipt.amount is None
    assert receipt.merchant == merchant


@pytest.mark.parametrize("text", [
    "Top up berhasil\nTotal Rp100.000", "Pengembalian dana berhasil\nTotal Rp20.000",
    "Total Bayar Rp20.000\nRefund Rp20.000\nPembayaran berhasil",
    "Jenis transaksi: Top Up\nBerhasil\nTotal Rp50.000",
    "GoPay\nTop Up Saldo\nBerhasil\nTotal Rp50.000",
    "DANA\nIsi saldo GoPay\nBerhasil\nTotal Rp50.000",
    "GoPay\nTop Up Dompet\nBerhasil\nTotal Rp50.000",
    "Berhasil\nTotal Rp20.000\nTop Up GoPay",
    "Berhasil\nTotal Rp20.000\nJika ada kendala, hubungi kami. Top Up",
    "Berhasil\nTotal Rp20.000\nTop up paid",
    "Berhasil\nTotal Rp20.000\nCek promo top up GoPay. Refund",
    "Berhasil\nTotal Rp20.000\nCek promo top up GoPay. Transaksi gagal",
    "Pembayaran berhasil\nTotal Rp20.000\nStatus: Isi saldo berhasil",
    "Pembayaran berhasil\nTotal Rp20.000\nTipe transaksi: Isi Ulang Saldo GoPay",
    "Berhasil\nTotal Rp20.000\nTop-up GoPay Rp20.000",
    "Berhasil\nTotal Rp20.000\nPromo isi saldo 20.000",
    "Berhasil\nTotal Rp20.000\nTransaction type: Top up",
    "Berhasil\nTotal Rp20.000\nTransfer masuk Rp20.000",
    "Berhasil\nTotal Rp20.000\nReversal", "Berhasil\nTotal Rp20.000\nStatus: VOID",
    "Top\nUp\nBerhasil\nTotal Rp20.000", "Isi\nSaldo\nBerhasil\nTotal Rp20.000",
])
def test_deposit_or_return_is_still_not_spending(text):
    assert read_receipt(text).amount is None


@pytest.mark.parametrize("proof", [
    "Lunas", "Transaksi disetujui", "Paid", "Payment completed", "APPROVED",
    "Dibayar 40000", "Total dibayar Rp40.000", "Amount Paid: IDR 40,000",
    "Tunai 50000\nKembali 10000",
])
def test_payment_proof(proof):
    text = "Total Rp40.000\n" + proof
    result = read_receipt(text)
    assert result.amount == 40000
    assert not result.is_clear
    assert read_receipt("Toko Biru\n" + text).is_clear


@pytest.mark.parametrize("method", [
    "QRIS: 40.000", "Debit 40.000", "Kartu 40.000", "E-wallet Rp40.000",
    "OVO Rp40.000", "Bayar pakai GoPay Rp40.000",
])
def test_method_needs_a_success_word(method):
    text = "Total Rp40.000\n" + method
    result = read_receipt(text)
    assert result.amount == 40000
    assert not result.is_clear
    assert not read_receipt("Toko Biru\n" + text).is_clear
    assert read_receipt("Toko Biru\n" + text + "\nLunas").is_clear


def test_ungrouped_payment_number_opens_form():
    # A plain number without Rp/IDR or thousands grouping is not treated as tender money.
    result = read_receipt("Total Rp40.000\nDebit 40000")
    assert result.is_clear is False


@pytest.mark.parametrize("text, expected", [
    ("Total 30.000\nPPN 11%\nGrand Total 34.900", 34900),
    ("Total Rp53.000\nDiskon Member -Rp5.000\nTotal Bayar Rp48.000", 48000),
    ("Total 80.000\nQRIS 40.000\nDebit 40.000", 80000),
    ("Total\nQRIS\nDebit\n80.000\n40.000\n40.000", 80000),
    ("Total 70.000\nQRIS 35.000\nQRIS 35.000\nSisa 0", 70000),
    ("Total 62.000\nQRIS 31.000\nDebit 31.000", 62000),
    ("Total 62.000\nQRIS 30.000\nDebit 32.000", 62000),
    ("Total 60.000\nQRIS 31.000\nDebit 31.000", None),
    ("QRIS 35.000\nQRIS 35.000", None),
    ("Total 80.000\nQRIS 80.000\nDebit 80.000", None),
    ("DebitRp30.000\nQRIS 30.000\nTotal 60.000", 60000),
    ("E-walletRp30.000\nQRIS 30.000", None),
    ("KartuRp30.000\nKartu 30.000", None),
    ("QRISRp30.000\nOVO 30.000", None),
    ("Total 53.000\nDiskon -5.000", None),
    ("Total dibayar 28.700\nBiaya layanan Rp1.000", None),
    ("Amount paid Rp28.700\nService fee Rp1.000", None),
    ("Total Rp28.700\nBiaya layanan Rp1.000\nQRIS Rp29.700", 29700),
    ("Total 23.000\nTunai 50.000\nKembali 27.000\nPPN 2.279", 23000),
    ("Total 23.000\nTunai 50.000\nKembali 28.000\nPPN 2.279", None),
    ("Total 23.000\nTunai 50.000\nKembali 27.000\nDiskon 2.279", None),
    ("Total dibayar 53.000\nDiskon 5.000\nQRIS 48.000", 48000),
    ("Grand Total 10.000\nGrand Total 20.000\nQRIS 20.000", None),
    ("Total 28.000\nBiaya tak terduga 4000", None),
    ("Jumlah 1.000\nHarga satuan 400", None),
    ("Nominal 1.000\nHarga satuan Rp250", None),
    ("Harga satuan\nNominal\nRp250\n1.000", None),
    ("Total 28.000\nRp2000 sisa saldo", 28000),
    ("QRIS 53000\nDiskon 5000\nTotal 48000", None),
    ("QRIS 53000\nBiaya 5000\nTotal 58000", None),
])
def test_final_amount_on_paid_receipt(text, expected):
    assert read_receipt(text + "\nLunas").amount == expected


@pytest.mark.parametrize("label", ["Biaya layanan", "Diskon", "Voucher", "PPN", "Potongan"])
@pytest.mark.parametrize("text", [
    "Merchant\nTotal belanja\n{}\nKedai Kemuning\nRp35.000\nRp3.000",
    "Merchant\nTanggal\nTotal belanja\n{}\nWarung Indah\n07/12/26\nRp45.000\nRp1.500",
    "Total belanja\n{}\nMerchant\nRp46.000\nRp2.000\nKopi Hijau",
    "Merchant\nTotal belanja\n{}\nKios Kola\n30.000\n3.000",
])
def test_columns_with_no_final_amount(label, text):
    assert read_receipt(text.format(label) + "\nPembayaran sukses").amount is None


@pytest.mark.parametrize("count", ["1000", "1.000", "1,000", "3"])
@pytest.mark.parametrize("fee", ["", "\nDiskon Rp0", "\nBiaya admin Rp0"])
def test_print_quantity(count, fee):
    text = f"Percetakan Angin\nBrosur A5\nJumlah {count}\nHarga satuan Rp250{fee}\nLunas"
    assert read_receipt(text).amount is None
    assert read_receipt(text + "\nQRIS Rp250.000").amount == 250000


@pytest.mark.parametrize("line", [
    "Pembayar ANGSA", "Driver MAHONI", "Dikirim ke MANGGA", "Pembayar/Buyer DELIMA",
    "Penumpang SEPAT", "Patokan rumah PINANG blok B", "Kopi Tepi (WA 0812•0000•0000)",
    "Kedai Teh / Pembayar MAWAR", "Pembayar LONTAR", "Kurir LADA", "Tujuan antar SALAK",
    "Kios 08•12‒34•56", "Pemesan•NILAM", "Kopi pembeli AYU", "Kopi uji@example.invalid",
    "Penerima barang MAWAR", "Pengantar MELATI", "Nama Penumpang ANGGREK", "Titik jemput BUDI",
    "PembayarNILAPUTIH", "DriverNILAPUTIH", "Atas namaNILAPUTIH", "MemberNILAPUTIH",
])
def test_contact_and_role_in_any_name_position(line):
    for prefix in ("", "Pembayaran Berhasil\n", "Merchant: ", "Ke\n"):
        assert read_receipt(f"{prefix}{line}\nTotal dibayar Rp21.700").merchant is None


@pytest.mark.parametrize("heading", [
    "Masa Berlaku: s/d", "Valid until 23:59", "Promo: Berlaku sampai", "Tanggal cetak",
    "Promo: berlaku sampai", "Estimasi pengiriman", "Batas pemakaian:", "Referensi",
    "Voucher\nBerlaku sampai", "Tanggal lahir", "Waktu pengantaran", "Jatuh tempo:",
    "Promo\n23:59", "Valid until\n20:30 WIB", "Delivery estimate", "Batas transaksi\ns/d",
    "Kode referensi 23:59", "Masa berlaku23:59", "Jatuh tempo23:59",
    "Promosi hingga pukul 12:00", "Masa promosi", "Delivery ETA",
])
def test_expiry_is_not_a_transaction(heading):
    text = f"Total dibayar Rp29.700\n{heading}\n31 Okt 2026"
    assert read_receipt(text).spent_on is None
    assert read_receipt("Tanggal pembayaran 25 Nov 2026\n" + text).spent_on == date(2026, 11, 25)


def test_specific_transaction_date_wins():
    assert read_receipt("12/11/26\nTanggal transaksi 13/12/26").spent_on == date(2026, 12, 13)
    assert read_receipt("12/11/26\n13/12/26").spent_on is None


@pytest.mark.parametrize("heading, printed, day, month", [
    ("Laundry Ceria", "15.10.26-13:30", 15, 10),
    ("Pembayaran berhasil\nRoti Kukus Ceria", "27 November 2026 • 19:54", 27, 11),
    ("Bukti pembayaran", "28/11/2026 15:35", 28, 11),
    ("Es Sari", "28/11/26", 28, 11), ("Gojek", "18 December 2026", 18, 12),
    ("Cuci Kering 3.5 kg", "19/12/26", 19, 12),
])
def test_date_below_receipt_heading(heading, printed, day, month):
    assert read_receipt(f"{heading}\n{printed}\nDebit 58000").spent_on == date(2026, month, day)


# Reconstructed from the rows printed in the user report. All data is invented.
@pytest.mark.parametrize("text, amount, merchant, day", [
    ("DANA\nPenerima: Ayam Geprek Mas Budi\n27/12/26\nNominal Rp19.000\nBiaya Admin Rp500\n"
     "Total Dibayar Rp19.500", 19500, "Ayam Geprek Mas Budi", 27),
    ("ShopeePay\nMerchant: Mie Gacoan Margonda\n26/12/26\nVoucher Rp5.000\n"
     "Total Pembayaran Rp28.000\nKoin Shopee didapat: 280", 28000, "Mie Gacoan Margonda", 26),
    ("INDOMARET POGUNG BARU\n22.12.26-16:40\nTOTAL 23.000\nTUNAI 50.000\n"
     "KEMBALI 27.000\nPPN 2.279", 23000, "INDOMARET POGUNG BARU", 22),
    ("GoRide\n18 December 2026\nAmount paid IDR 13,000", 13000, "GoRide", 18),
    ("GrabFood\n17 Dec 2026\nMerchant: Sate Taichan Senayan\nTotal 43000",
     43000, "Sate Taichan Senayan", 17),
    ("SECURE PARKING\n16/12/26\nTarif parkir Rp3.000", 3000, "SECURE PARKING", 16),
    ("FOTOKOPI & PRINT ABADI\n15/12/26\nJumlah bayar Rp25000", 25000, "FOTOKOPI & PRINT ABADI", 15),
    ("STARBUCKS COFFEE\n13 Dec 2026\nGrand Total IDR 46,200", 46200, "STARBUCKS COFFEE", 13),
    ("🧋 Boba Tea House 🍓✨\n6/12/26\nTotal Bayar Rp26.000 😋", 26000, "🧋 Boba Tea House 🍓✨", 6),
    ("TOKO BUKU TOGAMAS\n27/12/26\nPengirim UJI\nTotal 68000", 68000, "TOKO BUKU TOGAMAS", 27),
    ("Halte TransJakarta UI\n18/12/26\nTotal 3500", 3500, "Halte TransJakarta UI", 18),
    ("Paket Internet Sakti 15GB\n17/12/26\nTotal 55000", 55000, None, 17),
    ("Token Listrik Prabayar\n16/12/26\nTotal 52500", 52500, None, 16),
    ("KIMIA FARMA APOTEK\n15/12/26\nTotal 20500", 20500, "KIMIA FARMA APOTEK", 15),
    ("PERTAMINA SPBU 34-16401\n14/12/26\nTotal 25000", 25000, "PERTAMINA SPBU 34-16401", 14),
    ("FAMILYMART MARGONDA\n12/12/26\nTotal 27000", 27000, "FAMILYMART MARGONDA", 12),
    ("GrabBike Receipt\n10 Dec 2026\nTotal 14000", 14000, None, 10),
    ("HOLLAND BAKERY DEPOK\n21/12/26\nJumlah 4\nTotal 43000", 43000, "HOLLAND BAKERY DEPOK", 21),
    ("SOLARIA MARGO CITY\n19/12/26\nTotal Rp53.000\nDiskon Member -Rp5.000\n"
     "Total Bayar Rp48.000", 48000, "SOLARIA MARGO CITY", 19),
    ("WARTEG KHARISMA BAHARI\n14/12/26\nTotal 19000\nTunai 20000\nKembali 1000",
     19000, "WARTEG KHARISMA BAHARI", 14),
    ("FORECAST COFFEE\n13 Dec 2026\nTotal 32000\nCash 50000\nChange 18000",
     32000, "FORECAST COFFEE", 13),
    ("MARUGAME UDON\n12/12/26\nTotal 62000\nPB1 6200\nGrand Total 68200", 68200, "MARUGAME UDON", 12),
    ("YOSHINOYA INDONESIA\n11/12/26\nTotal 54000\nService 2700\nTax 5670\nGrand Total 62370",
     62370, "YOSHINOYA INDONESIA", 11),
], ids=["R03", "R04", "R08", "R12", "R13", "R14", "R15", "R17", "R25",
        "N07", "N16", "N17", "N18", "N19", "N20", "N22", "N24",
        "M04", "M06", "M14", "M15", "M16", "M17"])
def test_paid_user_examples(text, amount, merchant, day):
    result = read_receipt(text + "\nLunas")
    assert (result.amount, result.merchant, result.spent_on) == (amount, merchant, date(2026, 12, day))


@pytest.mark.parametrize("name, printed, amount, day", [
    ("SUPER INDO MARGONDA", "25/11/2026 17:10", 28000, 25),
    ("PECENONGAN MARTABAK", "18 Nov 2026", 38000, 18),
], ids=["M19", "M21"])
def test_last_month_receipts(name, printed, amount, day):
    grouped = f"{amount:,}".replace(",", ".")
    text = f"{name}\n{printed}\nQRIS {grouped}"
    assert not read_receipt(text).is_clear
    clear = read_receipt(text + "\nLunas")
    assert (clear.amount, clear.merchant, clear.spent_on, clear.is_clear) == (
        amount, name, date(2026, 11, day), True,
    )
    # Ungrouped digits after a payment method open the form.
    ungrouped = read_receipt(f"{name}\n{printed}\nQRIS {amount}")
    assert (ungrouped.merchant, ungrouped.spent_on, ungrouped.is_clear) == (
        name, date(2026, 11, day), False,
    )


def test_long_numeric_fragment():
    start = perf_counter()
    read_receipt(("2." * 5000)[:-1] + "!")
    assert perf_counter() - start < 0.2


def test_is_clear_on_valid_receipt_and_unknown_line():
    clear = read_receipt(
        "PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\n"
        "Total Rp25.000\nBiaya admin Rp0\nNo. Ref 000000123456"
    )
    assert clear.is_clear is True
    assert (clear.amount, clear.merchant, clear.spent_on) == (
        25000, "WARUNG BU SARI", date(2026, 12, 28),
    )

    with_extra = read_receipt(
        "PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\n"
        "Total Rp25.000\nBaris asing misterius\nNo. Ref 000000123456"
    )
    assert with_extra.is_clear is False
    assert with_extra.amount == 25000
    assert with_extra.spent_on == date(2026, 12, 28)

    with_unknown_middle = read_receipt(
        "Pembayaran Berhasil\nMerchant: Kopi Biru\nTotal Rp18.000\nKode aneh: ???"
    )
    assert with_unknown_middle.is_clear is False
    assert with_unknown_middle.amount == 18000
    assert with_unknown_middle.merchant == "Kopi Biru"


@pytest.mark.parametrize("text, amount, clear", [
    ("STRUK PENJUALAN\nTotal 38.000\nKartu 1234\nAPPROVED", 38000, False),
    ("Kedai Pagi\nSTRUK PENJUALAN\nTotal 38.000\nKartu 1234\nAPPROVED", 38000, True),
    ("TRANSAKSI BERHASIL\nKartu 7842\nTotal Rp78.000", 78000, False),
    ("Toko Pita\nTOTAL 80.000\nQRIS 40.000\nBCA 40.000\nLUNAS", 80000, True),
    ("Buku Biru\nTotal 75.000\nQRIS 30.000\nMandiri 45.000\nLunas", 75000, False),
    ("Merchant: Buku Biru\nTotal 75.000\nQRIS 30.000\nMandiri 45.000\nLunas", 75000, True),
    ("Kedai Rapi\nTotal 60.000\nBRI 20.000\nBNI 40.000\nLunas", 60000, True),
    ("Toko Pita\nTOTAL 80.000\nQRIS 40.000\nBCA 30.000\nLUNAS", None, False),
    ("Toko Pita\nTOTAL 80.000\nQRIS 40.000\nLUNAS", None, False),
])
def test_card_numbers_and_bank_split_payments(text, amount, clear):
    result = read_receipt(text)
    assert result.amount == amount
    assert result.is_clear is clear


@pytest.mark.parametrize("text", [
    "Konfirmasi Pembayaran\nTotal Rp23.000\nGoPay Rp23.000\nMasukkan PIN",
    "Konfirmasi pembayaran\nTotal Rp27.000\nOVO Rp27.000\nGeser untuk bayar",
    "KONFIRMASI\nTotal Rp40.000\nKartu 1234\nMasukkan PIN",
    "Konfirmasi Transaksi\nDebit Rp52.000\nMasukkan PIN Anda",
    "Lanjutkan pembayaran\nTotal Rp15.000\nQRIS Rp15.000",
    "RETUR PENJUALAN\nTOTAL 27.500\nTUNAI 27.500\nKEMBALI 0",
    "Dana dikembalikan\nStatus Berhasil\nTotal Rp58.000",
    "DANA\nTransaksi Berhasil\nDana Dikembalikan dari Merchant X\n27 Des 2026\nTotal Rp30.000",
    "Uang diterima\nTransaksi Berhasil\nTotal Rp46.000",
    "Kamu menerima uang\nDari Dompet Teman\nStatus Berhasil\nTotal Rp39.000",
    "Pembayaran QRIS diterima\nStatus Berhasil\nTotal Rp34.000",
    "Transaksi Berhasil\nTotal Rp52.500\nTop Up e-Money\nNomor Kartu 0000000000001234",
    "Transaksi Berhasil\n29 Des 2026 11:20\nTop Up BRIZZI\nTotal Rp50.000",
    "Berhasil\nTotal Rp75.000\nIsi Saldo Dompet Digital",
    "Pembayaran Berhasil\nKedai Putih\nTotal Rp33.000\nAyo top up sekarang",
    "T i d a k\nBerhasil\nTotal Rp61.000",
    "Pembayaran ga gal\nQRIS Rp24.000",
    "QRIS Rp3.000\nREJE CTED",
    "R E F U N D\nStatus Berhasil\nTotal Rp102.000",
    "Re\nfund\nPayment Successful\nTotal Rp53.000",
    "DANA DI\nKEMBALIKAN\nLUNAS\nTotal Rp10.000",
    "Isi Sa1do\nStatus berhasil\nNominal Rp100.000",
    "Top·Up\nBerhasil\nTotal Rp42.000",
    "T o p U p\nBerhasil\nTotal Rp22.000",
    "TRANSFER MA5UK\nBerhasil\nTotal Rp44.000",
    "Uang di\nterima\nSukses\nTotal Rp52.000",
    "MENERlMA UANG\nSUKSES\nTotal Rp76.000",
    "INCOMlNG TRANSFER\nPaid\nTotal Rp85.000",
    "DANA MA\u200bSUK\nBerhasil\nTotal Rp40.000",
])
def test_blocked_and_obfuscated_receipts_never_clear(text):
    result = read_receipt(text)
    assert result.is_clear is False


@pytest.mark.parametrize("text, expected_day", [
    ("Pembayaran Berhasil\nKantin Ubi\nSenin, 30 November 2026 23.58 WIB\nTotal Rp36.300",
     date(2026, 11, 30)),
    ("Pembayaran berhasil\nKopi Embun\nTanggal Pesanan: 30 Nov 2026\nTotal Rp48.000",
     date(2026, 11, 30)),
    ("Pembayaran QRIS berhasil\nMerchant: Roti Bulat\n29 Sep 2026 • 18.45 WIB\nTotal Rp24.000",
     date(2026, 9, 29)),
])
def test_new_date_formats_are_clear(text, expected_day):
    result = read_receipt(text)
    assert result.is_clear is True
    assert result.spent_on == expected_day


@pytest.mark.parametrize("stamp", [
    "Tanggal Transaksi: 29 Nov 2026 18.45 WIB", "Minggu, 29 November 2026 18:45 WIB",
])
def test_date_without_a_shop_needs_qris(stamp):
    details = f"{stamp}\nTotal Rp18.500"
    payment = read_receipt("Pembayaran Berhasil\n" + details)
    qris = read_receipt("Pembayaran QRIS Berhasil\n" + details)
    assert payment.spent_on == qris.spent_on == date(2026, 11, 29)
    assert not payment.is_clear
    assert qris.is_clear


@pytest.mark.parametrize("text", [
    "Lunas\n23•10•2026 00:00\nTotal Rp34.000",
    "Paid\n3\u200b0-11-2026\nTotal Rp71.000",
    "Lunas\nTotal Rp35.000\nExp|date\n2026-10-31",
    "Paid\nTotal Rp67.000\nBer1aku s.d.\n30-11-26",
    "Pembayaran Berhasil\nKopi Pagi\nTanggal 31/02/2026\nTotal Rp15.000",
    "Pembayaran Berhasil\nKopi Pagi\nDicetak 2026\nTotal Rp15.000",
    "Pembayaran Berhasil\nDicetak 2026\nTotal Rp15.000",
    "Pembayaran Berhasil\n12/11/26\n13/12/26\nTotal Rp15.000",
])
def test_unparsed_or_conflicting_date_is_never_clear(text):
    result = read_receipt(text)
    assert result.is_clear is False


@pytest.mark.parametrize("text", [
    "Pembayaran Berhasil\nDiantar oleh KEMIRI\nTotal Rp44.000",
    "Pembayaran Berhasil\nMitra Pengemudi: KENARI\nTotal Rp19.000",
    "Pembayaran berhasil\nNama Driver NIPAH\nTotal dibayar Rp32.000",
])
def test_known_person_detail_keeps_clear_without_merchant(text):
    without_shop = read_receipt(text)
    assert not without_shop.is_clear
    assert without_shop.merchant is None
    result = read_receipt("Bukti Pembayaran QRIS\n" + text)
    assert result.is_clear is True
    assert result.merchant is None


def test_sender_is_not_purchase_evidence():
    result = read_receipt("Transaksi Berhasil\nDari Rekening\nSIRIH\nTotal Rp21.300")
    assert not result.is_clear
    assert result.merchant is None


@pytest.mark.parametrize("text", [
    "Berhasil\nP e m b a y a r RAMI\nTotal Rp31.000",
    "Pembayaran berhasil\nMerchant : Nama_Penumpang ROTAN\nTotal Rp41.000",
    "Transaksi Berhasil\nDri\u200bver KAPAS\nTotal Rp17.000",
    "Pembayaran berhasil\nMerchant: Penerima/AKASIA\nTotal Rp15.000",
])
def test_obfuscated_person_never_becomes_merchant_or_clear(text):
    result = read_receipt(text)
    assert result.is_clear is False
    if "P e m b a y a r" not in text:
        assert result.merchant is None


@pytest.mark.parametrize("fragment", [
    "2.", "1.2.3.", "1 . 2 ", "status: ", "jika tidak ", "if your ",
    "Pembayaran ", "1\n", "Rp1\n", "Total\n", "QRIS 20.000\n",
    "1 2.", "a " * 20, "12/", "23 Nov ",
])
def test_long_adversarial_inputs_stay_fast(fragment):
    text = ((fragment * (1 + 10000 // len(fragment)))[:9999]) + "!"
    start = perf_counter()
    read_receipt(text)
    assert perf_counter() - start < 0.2


@pytest.mark.parametrize("text", [
    "Gaji Bulan Ini\nBerhasil\nTotal Rp900.000",
    "Pinjaman cair\nBerhasil\nTotal Rp500.000",
    "Pencairan Dana\nBerhasil\nTotal Rp90.000",
    "Tarik tunai\nBerhasil\nTotal Rp100.000",
    "Penarikan tunai\nPembayaran Berhasil\nTotal Rp100.000",
    "Pembayaran Berhasil\nSetor tunai\nTotal Rp9.000",
    "Pembayaran Berhasil\nSetoran\nTotal Rp9.000",
    "Kasbon\nLunas\nTotal Rp50.000",
    "Pembayaran Berhasil\nTotal Rp44.000\nSisa tagihan Rp20.000",
])
def test_non_purchase_and_partial_bill_never_clear(text):
    result = read_receipt(text)
    assert result.is_clear is False


def test_fee_disagreement_not_clear():
    bad = read_receipt("Pembayaran Berhasil\nWarung Ani\nSubtotal Rp20.000\nBiaya admin Rp2.000\nTotal Rp25.000")
    assert bad.is_clear is False
    good = read_receipt("Pembayaran Berhasil\nWarung Ani\nSubtotal Rp20.000\nBiaya admin Rp2.000\nTotal Rp22.000")
    assert good.is_clear is True
    assert good.amount == 22000


def test_remaining_bill_zero_stays_clear():
    text = "Kedai Miring\nTotal 64.000\nKartu debit 32.000\nQRIS 32.000\nSisa tagihan Rp0"
    assert not read_receipt(text).is_clear
    result = read_receipt(text + "\nLunas")
    assert result.is_clear is True
    assert result.amount == 64000


def test_unlabelled_name_needs_purchase_evidence():
    # Unknown label "Iuran Bulanan" with only "Berhasil" has no purchase evidence.
    unclear = read_receipt("Iuran Bulanan\nBerhasil\nTotal Rp75.000")
    assert unclear.is_clear is False
    # A successful payment cannot turn arbitrary text into a shop name.
    unknown = read_receipt("Pembayaran Berhasil\nIuran Bulanan\nTotal Rp75.000")
    assert not unknown.is_clear
    assert unknown.merchant is None
    clear_shop = read_receipt("Warung Pagi\nLunas\nTotal Rp75.000")
    assert clear_shop.is_clear is True
    labelled = read_receipt("Berhasil\nMerchant: Iuran Bulanan\nTotal Rp75.000")
    assert not labelled.is_clear
    assert labelled.merchant == "Iuran Bulanan"


@pytest.mark.parametrize("detail", [
    "Total Rp1{}25.000", "Total Rp125{}.000", "Total Rp12{}5.000",
    "2{}8 Des 2026\nTotal Rp125.000",
    "Jumlah 2{}5\nHarga satuan Rp5.000\nTotal Rp125.000",
    "Total Rp125.000\nCash Rp1{}50.000\nChange Rp25.000",
    "Total Rp125.000\nCash Rp150.000\nChange Rp2{}5.000",
])
def test_controls_in_numbers_act_like_spaces(detail):
    text = "WARUNG UJI\nBerhasil\n" + detail
    assert read_receipt(text.format("")).is_clear
    expected = read_receipt(text.format(" "))
    assert not expected.is_clear
    for codes in (range(10), range(11, 32), range(127, 160), range(0xd800, 0xe000)):
        for code in codes:
            assert read_receipt(text.format(chr(code))) == expected, hex(code)


def test_controls_around_columns_preserve_receipt():
    expected = read_receipt("WARUNG UJI\nBerhasil\nTotal Rp25.000")
    assert expected.is_clear and expected.amount == 25000
    assert read_receipt("\tWARUNG \tUJI\x00\r\n\x80Berhasil\udfff\r\n\tTotal\tRp25.000\x07") == expected


@pytest.mark.parametrize("text", [
    "QRIS BERHASIL\nWARUNG BU SARI\nRef\x00erensi\nNominal\nSaldo\n10000\nRp25.000\nRp10.000",
    "QRIS BERHASIL\nWARUNG BU SARI\nRef\x00erensi\n28-Des-26\nTotal Rp25.000",
], ids=["different_amount", "different_date"])
def test_controls_with_different_readings_are_not_clear(text):
    spaced = read_receipt(text.replace("\x00", " "))
    joined = read_receipt(text.replace("\x00", ""))
    assert spaced.is_clear and joined.is_clear
    assert (spaced.amount, spaced.spent_on) != (joined.amount, joined.spent_on)
    assert read_receipt(text).is_clear is False
