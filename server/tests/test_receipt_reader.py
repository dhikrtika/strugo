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
    assert read_receipt(text).amount == (expected if text.startswith("Total") else None)
    assert read_receipt("Sukses\n" + text).amount == expected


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
    ("Rp500\nRp500", None), ("Sukses\nRp500\nRp500", None),
    ("Total 500\nTotal Rp500", 500),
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
        assert read_receipt("Rp18.000\n" + text).amount == 18000


def test_exclusions_keep_valid_amounts():
    text = "Rp 18.000\nPembayaran Berhasil\nKOPI UJI\nSaldo kamu Rp 150.000"
    assert read_receipt(text).amount == 18000
    for total in ("Total Rp18.000", "Total\nRp18.000"):
        assert read_receipt("Metode pembayaran saldo\n" + total).amount == 18000
    for shop in ("KOPI TIPIS", "TOKO HEMATKU"):
        text = shop + "\nRp18.000"
        assert read_receipt(text).amount is None
        assert read_receipt("Sukses\n" + text).amount == 18000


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
    text = "Rp18.000\nRp90.000 sisa saldo"
    assert read_receipt(text).amount is None
    assert read_receipt("Sukses\n" + text).amount == 18000


# Reconstructed from the user report. Date fallback belongs to the API.
@pytest.mark.parametrize("text, amount, merchant, day", [
    ("GoPay\nPembayaran QRIS berhasil\nWarung Nasi Padang Sederhana\n"
     "Metode Pembayaran: GoPay\nTotal Rp22.000\n29 Des 2026",
     22000, "Warung Nasi Padang Sederhana", 29),
    ("OVO\nMerchant: Kopi Kenangan Kampus\nPoin 50\nDiskon 3000\nSaldo Rp40000\n"
     "Total Rp20000\n28 Des 2026", 20000, "Kopi Kenangan Kampus", 28),
    ("DANA\nPenerima: Ayam Geprek Mas Budi\nNominal Rp19.000\nBiaya Admin Rp500\n"
     "Total Dibayar Rp19.500\nSaldo Rp80.000\n27/12/26", 19500, "Ayam Geprek Mas Budi", 27),
    ("ShopeePay\nMerchant: Mie Gacoan Margonda\nVoucher 5000\nKoin 100\n"
     "Total Rp28000\n26/12/26", 28000, "Mie Gacoan Margonda", 26),
    ("m-BCA\nBeneficiary: BAKSO PAK KUMIS\nAmount IDR 25,000.00\n25/12/26",
     25000, "BAKSO PAK KUMIS", 25),
    ("Livin' Mandiri\nPenerima KANTIN TEKNIK UI\nBiaya Rp500\n"
     "Total Transaksi Rp15.500\n24/12/26", 15500, "KANTIN TEKNIK UI", 24),
    ("BRImo\nQRIS\nMerchant: WARTEG BAHARI JAYA\nTotal Rp16000\n23/12/26",
     16000, "WARTEG BAHARI JAYA", 23),
    ("INDOMARET POGUNG BARU\nJl. Contoh 5\n22.12.26-16:40\nDiskon 1000\n"
     "TOTAL 23.000\nTUNAI 50.000\nKembali 27.000", 23000, "INDOMARET POGUNG BARU", 22),
    ("ALFAMART DAGO ATAS\n21/12/26\nTotal Belanja 18.500\nTunai 20000\nKembali 1500",
     18500, "ALFAMART DAGO ATAS", 21),
    ("ANGKRINGAN MAS JOKO\n20/12/26\nNasi Kucing\n2 x Teh Rp3000\nTotal Rp16.000",
     16000, "ANGKRINGAN MAS JOKO", 20),
    ("BERKAH LAUNDRY EXPRESS\nCuci Kering 3.5 kg\nTotal 24500\n19/12/26",
     24500, "BERKAH LAUNDRY EXPRESS", 19),
    ("GoRide\nTrip summary\nService fee 1000\nVoucher 3000\nAmount paid IDR 13,000\n"
     "18 December 2026", 13000, "GoRide", 18),
    ("GrabFood\nPayment successful\nSate Taichan Senayan\nDelivery fee 5000\n"
     "Discount 2000\nTotal IDR 43,000\n17 December 2026", 43000, "Sate Taichan Senayan", 17),
    ("SECURE PARKING\nTarif Parkir: Rp 3.000\n16/12/26", 3000, "SECURE PARKING", 16),
    ("FOTOKOPI & PRINT ABADI\nJumlah Bayar Rp25.000\n15/12/26",
     25000, "FOTOKOPI & PRINT ABADI", 15),
    ("Payment successful\nPaid to Kantin Fasilkom - Bu Dewi\nIDR 14,000\n14/12/26",
     14000, "Kantin Fasilkom - Bu Dewi", 14),
    ("STARBUCKS COFFEE\nLatte 42,000\nTax 4,200\nGrand Total IDR 46,200\n13/12/26",
     46200, "STARBUCKS COFFEE", 13),
    ("WARUNG SOTO LAMONGAN\n12/12/26\nTotal Rp l5.OOO", None, "WARUNG SOTO LAMONGAN", 12),
    ("WARUNG MIE AYAM PAK NO 11/12/26 Total Rp17.500", None, None, None),
    ("Merchant\nKedai Kopi Tuku\nTotal\nRp27.000\nTanggal\n10/12/26",
     27000, "Kedai Kopi Tuku", 10),
    ("Merchant\nTanggal\nNominal\nAdmin\nTotal\nBakmi GM Kampus\n09/12/26\n"
     "Rp31000\nRp1000\nRp32000", 32000, "Bakmi GM Kampus", 9),
    ("Total Rp12.000\n8/12/26", 12000, None, 8),
    ("WARUNG PECEL LELE MAS ADI\nTotal Rp21000", 21000, "WARUNG PECEL LELE MAS ADI", None),
    ("Merchant: " + "A" * 120 + "\nTotal Rp19000\n7/12/26", 19000, "A" * 100, 7),
    ("🧋 Boba Tea House 🍓✨\nTotal Bayar Rp26.000 😋\n6/12/26", 26000, "🧋 Boba Tea House 🍓✨", 6),
    ("TOKO ALAT TULIS PINTAR\nTotal 33000\n31/12/26", 33000, "TOKO ALAT TULIS PINTAR", 31),
    ("TOKO BUKU GRAMEDIA\nTotal 75000\n30/12/26", 75000, "TOKO BUKU GRAMEDIA", 30),
    ("KEDAI MARKER_Z9Q7X_MERCH\nCatatan: MARKER_Z9Q7X_BODY\nTotal 11000\n05/12/26",
     11000, "KEDAI MARKER_Z9Q7X_MERCH", 5),
    ("Saldo Rp500000\nNo Ref 123456", None, None, None),
    ("SeaBank\nMerchant: Mixue Ice Cream\nTotal Rp16.000,00\n3/12/26",
     16000, "Mixue Ice Cream", 3),
    ("WARUNG MAJU\nTOTAL 23.000\nTUNAI Rp50.000", 23000, "WARUNG MAJU", None),
    ("KEDAI KOPI\nSubtotal Rp30.000\nDiskon -Rp5.000\nBayar Rp25.000", 25000, "KEDAI KOPI", None),
    ("WARUNG TEGAL\nNominal Rp20.000\nBiaya Admin Rp2.500", None, "WARUNG TEGAL", None),
    ("KANTIN A\nSaldo Awal Rp500.000\nTotal Pembayaran Rp15.000", 15000, "KANTIN A", None),
    ("LAUNDRY KAMPUS\n081234567890\nTotal Rp12.000", 12000, "LAUNDRY KAMPUS", None),
    ("KEDAI SOTO\nSubtotal Rp35000\nBiaya Admin Rp2000\nTotal Dibayar Rp37000",
     37000, "KEDAI SOTO", None),
    ("ALFAMART\nSubtotal Rp35000\nDiskon Rp3000\nTotal Belanja Rp32000", 32000, "ALFAMART", None),
], ids=[f"R{i:02}" for i in range(1, 38)])
def test_user_receipts(text, amount, merchant, day):
    result = read_receipt(text)
    assert result.amount == amount
    assert result.merchant == merchant
    assert result.spent_on == (date(2026, 12, day) if day else None)


@pytest.mark.parametrize("text, expected", [
    ("Ongkos kirim\nRp9.000", None), ("Service charge\nRp1.500", None),
    ("Batas harian\nRp2.500.000", None),
    ("Subtotal Rp27000\nDiskon Rp5000\nBayar Rp22000", 22000),
    ("Sukses\nBatas harian\nRp9000", None), ("Berhasil\nPlafon bulanan\nRp500", None),
    ("Payment successful\nIDR 23,456", 23456),
    ("Bayar dengan QRIS\nTunai Rp50.000", None),
    ("Bayar dengan QRIS\nNominal Rp24.000", 24000),
    ("Bayar pakai QRIS\nTotal Rp12.000", 12000),
    ("Jumlah Rp12500\nBiaya transfer Rp0", 12500),
    ("Paid amount IDR 21,000\nService fee IDR 500", 21000),
    ("Nominal 5000\nBiaya admin Rp0", 5000), ("Jumlah 5000\nDiskon -Rp500", None),
    ("Subtotal 8000", 8000), ("Sub total 8000\nVoucher Rp500", None),
    ("Subtotal 8000\nTax 0", None), ("Subtotal 8000\nOngkos kirim Rp500", None),
    ("Total tagihan 7000\nDibayar 6000", None), ("Total 5000\nBayar 5000", 5000),
])
def test_payment_evidence(text, expected):
    assert read_receipt(text).amount == expected


@pytest.mark.parametrize("text, expected", [
    ("Nominal\nBiaya admin\nTotal\nSisa saldo\nRp20.000\nRp500\nRp20.500\nRp80.000", 20500),
    ("No. Ref\nTotal\nSisa saldo\n000123456\nRp25.000\nRp50.000", 25000),
    ("Tanggal\nTotal\nSisa saldo\n28122026\nRp25.000\nRp50.000", None),
    ("Nominal\nBatas baru\nTotal\nRp500\nRp1000\nRp1500", None),
    ("Total\nAdmin\nRp500\nRp1000\nRp1500", None),
    ("Nominal\nTotal\nRp1000", None), ("Total\nTanggal\nRp7000\nRp8000", None),
    ("No. Ref\nTotal\nRp123\nRp20000", None), ("Merchant\nTotal\n1234\nRp500", None),
    ("Total\nAdmin\nRp500\nKopi", None), ("Jumlah\nBiaya admin\nRp500\nRp0", 500),
])
def test_columns(text, expected):
    assert read_receipt(text).amount == expected


@pytest.mark.parametrize("status", [
    "Pembayaran GAGAL", "Transaksi dibatalkan", "Batal", "Menunggu pembayaran",
    "Status: pending", "Payment failed", "Kedaluwarsa", "Payment expired",
    "Status: Pembayaran ditunda", "Transaksi dalam proses", "Pembayaran tertunda",
    "Gagal karena saldo tidak cukup", "Transaction canceled", "Status transaksi\nDibatalkan", "QRIS ditolak",
])
def test_unsuccessful(status):
    assert read_receipt(status + "\nTotal Rp22000").amount is None


@pytest.mark.parametrize("name", ["Warung Gagal Diet", "Kedai Pending", "Batal Lapar"])
def test_status_in_name_or_advice(name):
    text = f"Pembayaran berhasil\n{name}\nTotal Rp500\nJika transaksi gagal, hubungi kami"
    result = read_receipt(text)
    assert (result.amount, result.merchant) == (500, name)


@pytest.mark.parametrize("line, total, amount", [
    ("Berlaku hingga 12/10/2026", "Rp25.000", 25000),
    ("Kode referensi: 03/12/2024", "Rp23000", 23000),
    ("Promo 02/02/2025", "Rp9000", 9000), ("Due date: 1/12/26", "Rp6500", 6500),
    ("Jatuh tempo\n12/10/26", "Rp7200", 7200), ("Expiry date\n22/12/26", "Rp900", 900),
])
def test_unrelated_dates(line, total, amount):
    result = read_receipt(line + "\nTotal " + total)
    assert result.spent_on is None
    assert result.amount == amount
    assert read_receipt(line + "\nTanggal transaksi: 28/12/26").spent_on == date(2026, 12, 28)


def test_date_conflict():
    assert read_receipt("Tanggal 1/12/26\nTransaction date: 2/12/26").spent_on is None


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
    ("Studio Layar\nJumlah 34000\nAdmin fee IDR 0.00", 34000),
    ("Transfer berhasil\nKe: Kue Senja\nIDR 8,001", 8001),
    ("Saldo akhir 10000\nBayar QRIS\nTotal transaksi Rp90.000", 90000),
    ("Warung Kopi\nJumlah bayar\nRp 6.700,00", 6700),
    ("Kupon 1000\nNominal 16000\nPayment total IDR 15,000", 15000),
    ("Nama toko\nTanggal\nTotal\nBuku Kecil\n21 Nov 26\nRp32.500", 32500),
    ("Nominal\nFee\nAmount paid\nBalance\n12000\n500\n12500\n67500", 12500),
    ("Transaction ID\nTotal\nAB-098\nRp44.500", 44500),
    ("Metode Pembayaran: Kartu\nSub total Rp88.100", 88100),
    ("Status: Berhasil\nTanggal: 2026-08-01\nRp2.750", 2750),
    ("Toko Gagal Fokus\nPembayaran sukses\nTotal bayar 14444", 14444),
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
], ids=[f"new-{i:02}" for i in range(1, 26)])
def test_new_receipts(text, expected):
    assert read_receipt(text).amount == expected


@pytest.mark.parametrize("heading", [
    "Masa berlaku", "Tanggal kedaluwarsa", "Tanggal jatuh tempo", "Tanggal promo",
    "Kode transaksi", "Reference number", "Valid until",
])
def test_split_unrelated_date(heading):
    result = read_receipt(f"{heading}\n01/03/26\nTotal Rp8200")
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


@pytest.mark.parametrize("line", [
    "Jika pembayaran gagal, hubungi kami", "Hubungi kami apabila transaksi gagal",
    "Bila pembayaran dibatalkan, cek saldo", "Coba lagi kalau transaksi gagal",
    "Call us if payment failed", "KEDAI TIDAKGAGAL", "Warung Pendingin",
])
def test_help_and_word_boundaries(line):
    assert read_receipt(line + "\nTotal Rp12.000").amount == 12000


def test_help_is_not_a_status_or_a_name():
    result = read_receipt("Hubungi kami bila pembayaran gagal\nTotal Rp12.000")
    assert result.amount == 12000
    assert result.merchant is None


def test_explicit_success_with_shop_name():
    result = read_receipt("WARUNG GAGAL MOVE ON\nTotal Rp12.000\nPembayaran berhasil")
    assert (result.amount, result.merchant) == (12000, "WARUNG GAGAL MOVE ON")
    assert read_receipt("Transaksi berhasil diproses\nTotal Rp12.000").amount == 12000
    assert read_receipt("Pembayaran berhasil\nTidak berhasil\nTotal Rp12.000").amount is None


@pytest.mark.parametrize("count", [
    "Total Item 3", "Total: 3 item", "Total Qty: 3", "Total: 3 QTY", "Total items = 3",
])
def test_item_count_is_not_a_total(count):
    assert read_receipt(count + "\nTotal Bayar Rp45.000").amount == 45000
    assert read_receipt(count + "\nTotal Bayar: Rp45.000").amount == 45000
    assert read_receipt(count).amount is None


def test_unreadable_total_still_blocks_subtotal():
    assert read_receipt("Total Rp25.O00\nSubtotal Rp20.000").amount is None


@pytest.mark.parametrize("label", ["Jumlah", "Amount", "Nominal", "Jumlah pembayaran"])
def test_money_needs_evidence(label):
    for separator in (" ", ": ", " = ", "\n"):
        assert read_receipt(f"{label}{separator}3\nHarga satuan Rp12000").amount is None
        assert read_receipt(f"{label}{separator}3\nAdmin Rp0").amount is None
        assert read_receipt(f"{label}{separator}12000").amount is None
        assert read_receipt(f"{label}{separator}12.000").amount == 12000
        assert read_receipt(f"{label}{separator}Rp3").amount == 3


@pytest.mark.parametrize("text, expected", [
    ("Jumlah 3\nHarga satuan Rp12000\nQRIS Rp36000", 36000),
    ("Total belanja Rp42000\nDiskon Rp4000\nQRIS Rp38000", 38000),
    ("Total 42.000\nVoucher spesial -Rp4000", None),
    ("Total transaksi Rp42000\nBiaya penanganan: 1500", None),
    ("Total\n42.000\nDiskon\n4.000\nBayar\n38.000", 38000),
    ("Total 42.000\nDiskon Rp0", 42000),
    ("Total 14.000\nTunai 20.000\nKembali 6.000", 14000),
    ("Total 42.000\nQRIS Rp20.000\nDebit Rp22.000", None),
    ("Total 42.000\nMetode pembayaran: QRIS", 42000),
    ("Total 42.000\nQRIS\nTransaksi berhasil", 42000),
])
def test_final_payment(text, expected):
    assert read_receipt(text).amount == expected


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
    result = read_receipt(f"{heading}\n04/09/2026\nTotal Rp18.700")
    assert (result.amount, result.spent_on) == (18700, None)


@pytest.mark.parametrize("text, day", [
    ("27 Desember 2026 • 19:05", 27), ("13 Dec 2026 10:20 AM", 13),
    ("22.12.26-16:40 2.0.15", 22), ("Tgl: 19 Des 2026", 19),
    ("Pesan: Semangat belajar\n26 Des 2026", 26), ("Waktu transaksi\n26 Des 2026", 26),
])
def test_transaction_date_formats(text, day):
    assert read_receipt(text).spent_on == date(2026, 12, day)


def test_date_after_complete_columns():
    text = "Merchant: Warmindo Burjo Mba Yanti\nNominal\nBiaya Admin\nTotal\nRp14.000\nRp1.000\nRp15.000"
    result = read_receipt(text + "\n23 Des 2026")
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
    assert perf_counter() - start < 0.5


@pytest.mark.parametrize("label", ["Nominal", "Subtotal", "Total"])
def test_unknown_payment_blocks_any_earlier_amount(label):
    for separator in (" ", ": ", " = ", "\n"):
        text = f"{label}: Rp42.000\nDompet permai{separator}Rp38.000"
        assert read_receipt(text).amount is None


@pytest.mark.parametrize("text", [
    "Total\nDiskon\nRp42.000\nRp4.000",
    "Total belanja\nBiaya layanan\nRp42.000\nRp4.000",
    "Total 42.000\nBayar 50.000\nKembali 8.000",
    "Total Rp42.000\nQRIS Rp4.000\nTunai Rp38.000",
    "Total Rp42.000\nDebit Rp5.000\nBayar Rp37.000",
])
def test_uncertain_breakdown_is_not_a_final_payment(text):
    assert read_receipt(text).amount is None


@pytest.mark.parametrize("line", [
    "Jika butuh bantuan, telepon kami — transaksi gagal",
    "Bila perlu hubungi kami: belum lunas", "If needed call us | payment failed",
    "Status: Unsuccessful. If necessary, try again",
])
def test_help_cannot_hide_a_new_clause(line):
    assert read_receipt(f"{line}\nTotal Rp7.000").amount is None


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
