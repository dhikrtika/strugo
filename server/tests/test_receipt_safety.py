"""Invented receipts reconstructed from the audit and related boundary cases."""

from datetime import date
from time import perf_counter, process_time

import pytest

from receipt_reader import read_receipt


PAID = "Pembayaran QRIS Berhasil\nKedai Biru\nTotal Rp25.000"


@pytest.mark.parametrize("status", [
    "REF\nUND", "r e F\n\nu N d", "Re\nfund", "CAN\nCEL", "CAN\nCELLED",
    "GA\nGAL", "BA\nTAL", "VO\nID", "FAI\nLED", "PENGEM\nBALIAN",
    "r e f\n\nu N d E d", "VO\nIDED", "VOI\nDING", "CAN\nCELS", "REVER\nSALS",
    "FAI\nLING", "CAN\nCELLING", "REJ\nECTS",
])
def test_split_status_blocks_payment(status):
    result = read_receipt(f"{PAID}\n{status}")
    assert not result.is_clear
    assert result.amount is None


@pytest.mark.parametrize("shop, detail, amount", [
    ("Kopi Ref", "Total\n25000\nREF 12345", 25000),
    ("Und Coffee", "Total 25.000,00\nNo. Ref\n0812345678", 25000),
    ("Kedai Uji", "Total Rp25.000\nREF\n12345", 25000),
    ("Kedai Uji", "Total 62812\nNo. Ref\nUND", 62812),
    ("Kedai Uji", "Total 628.123.456", 628123456),
    ("Kedai Cancel", "Total Rp25.000", 25000),
    ("Kopi Payl Ater", "Total Rp25.000", 25000),
    ("Kedai Uji", "Total Rp628.123.456", 628123456),
    ("Kedai Uji", "Total Rp025000", 25000),
    ("Kedai Uji", "Total Rp62812,00", 62812),
    ("Kedai Uji", "Total Rp25.000\nREF\nUNDEFINED", 25000),
    ("Kedai Uji", "Total Rp25.000\nREF REFUNDS", 25000),
])
def test_valid_totals_and_references_stay_clear(shop, detail, amount):
    result = read_receipt(f"Pembayaran QRIS Berhasil\n{shop}\n{detail}")
    assert result.is_clear
    assert (result.merchant, result.amount) == (shop, amount)


@pytest.mark.parametrize("detail", [
    "Jumlah 02\nHarga satuan 12.500", "Poin 0012", "Poin 000012", "Biaya admin 00",
    "Tunai 025000", "Tunai 030000\nKembali 05000",
])
def test_padded_details_preserve_total(detail):
    result = read_receipt(f"{PAID}\n{detail}")
    assert result.is_clear
    assert (result.amount, result.merchant) == (25000, "Kedai Biru")


@pytest.mark.parametrize("chunk", ["R\n", "REF\nUNX\n", "628"])
def test_split_status_and_number_scan_is_fast(chunk):
    text = (chunk * 10000)[:10000]
    start = process_time()
    read_receipt(text)
    assert process_time() - start < 0.1


@pytest.mark.parametrize("total, adjustment", [
    ("35.000", "Promo GoFood -Rp5.000"),
    ("30.000", "Voucher Toko -Rp5.000"),
    ("30.000", "Pengiriman Rp8.000"),
    ("32.000", "Promo Ongkir -Rp6.000"),
    ("50.000", "Kupon Member -Rp5.000"),
    ("30.000", "Pengantaran Rp8.000"),
])
def test_adjustment_needs_a_final_total(total, adjustment):
    text = f"Pembayaran Berhasil\nToko Biru\nTotal Belanja Rp{total}\n{adjustment}"
    assert not read_receipt(text).is_clear


@pytest.mark.parametrize("stamp, day", [
    ("No. Ref 123456\n12 Sep 2026", date(2026, 9, 12)),
    ("ID Transaksi 123456\n14 Okt 2026", date(2026, 10, 14)),
    ("No. Pesanan AB-123\n16 Nov 2026", date(2026, 11, 16)),
    ("NMID ID12345\n17/11/26", date(2026, 11, 17)),
    ("Info tanggal: 18 Nov 2026", date(2026, 11, 18)),
    ("Info waktu: 25 Okt 2026 10:30 WIB", date(2026, 10, 25)),
])
def test_payment_date_is_kept(stamp, day):
    result = read_receipt(f"{PAID}\n{stamp}")
    assert result.spent_on == day
    assert result.is_clear


@pytest.mark.parametrize("extra", [
    "Promo spesial\n30 Nov 2026", "Kasir\n10/10/2026", "Cicilan 3x 10/10/2026",
    "No. Ref\n30 Nov 2026", "Tanggal transaksi 12 Sep 2026\n13 Okt 2026",
    "Tanggal 02/11/26\nTanggal pembayaran 03/11/26", "Tanggal cetak 01/12/26",
    "Promo berlaku hingga\n12/11/26", "Info tanggal: 31 Nov 2026",
    "Nama Kasir 12/11/26", "No. Ref 123456\nTanggal 11/12", "Tanggal pengiriman 22/12/26",
])
def test_ambiguous_dates_do_not_fall_back_to_today(extra):
    assert not read_receipt(f"{PAID}\n{extra}").is_clear


@pytest.mark.parametrize("extra", [
    "30 Nov 2026 81:92 WIB", "SundayBonus 10 Nov 2026", "Tanggal 30 Nov 2026 18:66 WIB",
    "Merchant: Kedai 12.10", "Merchant: Toko 09-11", "Merchant: Kopi 1 2 3 4 5 6 7 8",
    "No. Ref 0000123\n30 Nov 2026\nInfo waktu 29 Nov 2026",
])
def test_ambiguous_date_or_numbers_in_shop(extra):
    assert not read_receipt(f"Pembayaran berhasil\nTotal Rp25.000\n{extra}").is_clear


@pytest.mark.parametrize("extra", [
    "Tanggal cetak 01/12/26", "Promo berlaku hingga\n12/11/26", "Tanggal pengiriman 22/12/26",
])
def test_distinct_expiry_print_and_delivery_dates(extra):
    result = read_receipt(f"{PAID}\nTanggal transaksi 11/10/26\n{extra}")
    assert result.is_clear
    assert result.spent_on == date(2026, 10, 11)


@pytest.mark.parametrize("parts", [
    "BSI 40.000\nQRIS 40.000", "GoPay Coins Rp5.000\nQRIS Rp20.000",
    "Flazz 30.000\nQRIS 45.000", "DP Rp50.000\nTotal Rp150.000",
    "Uang muka Rp50.000\nTotal Rp150.000", "Visa 45.000\nQRIS 45.000",
    "Dompet Baru 40.000\nQRIS 40.000", "Dompet Baru 40.000\nTotal 40.000",
    "Total 20.000\nTunai 25.000", "Nominal Rp20.000\nTotal Rp25.000",
    "Subtotal Rp20.000\nTotal Rp25.000", "Total Rp20.000\nTotal dibayar Rp25.000",
    "Pajak abc%\nTotal 20.000", "Total 15.00", "2 x Roti Rp4.000\nTotal 7.000",
    "2 x Roti Rp4.000\nBiaya admin 500\nDiskon Rp100\nPajak 200\nTotal 8.700",
    "Teh Rp5.000\nTotal 5.000\nTunai 5.000\nKembali 0\nPPN Rp500",
    "Teh Rp5.000\nBiaya admin ++Rp500\nTotal Rp5.500",
    "Teh Rp5.000\nDiskon --Rp500\nTotal Rp4.500",
    "Total 30.000\nPPN 11%\nGrand Total 34.900",
    "Total 20.000\nVoucher member Rp500\nTotal 20.000",
    "Total Rp20.000\nKartu debit 2000",
    "Subtotal Rp20.000", "Teh Rp5.000\nSubtotal Rp5.000", "Teh Rp5.000\nQRIS Rp5.000",
    "Total Rp20.000\nRp25.000\nDiskon -Rp5.000\nTotal dibayar Rp15.000",
    "Rp10.000\nNominal Rp10.000", "Subtotal Rp22.000\nPajak -Rp2.000\nTotal 20.000",
    "Subtotal Rp22.000\nDiskon +Rp2.000\nTotal 20.000",
])
def test_ambiguous_or_inconsistent_money(parts):
    assert not read_receipt(f"Pembayaran berhasil\nToko Biru\n{parts}").is_clear


@pytest.mark.parametrize("parts, amount", [
    ("2 x Roti Rp4.000\nBiaya admin 500\nDiskon Rp100\nPajak 200\nTotal 8.600", 8600),
    ("Subtotal 10.000\nPPN 11%\nGrand Total 11.100", 11100),
    ("Total 80.000\nQRIS 30.000\nDebit 50.000", 80000),
    ("Total 25.000\nTunai 30.000\nKembali 5.000", 25000),
])
def test_exact_breakdowns(parts, amount):
    result = read_receipt(f"Pembayaran berhasil\nToko Biru\n{parts}")
    assert result.amount == amount
    assert result.is_clear


def test_order_total_requires_known_lines():
    text = "Payment successful\nMerchant: Kedai Ceria\nOrder total IDR 22,000"
    result = read_receipt(text)
    assert result.is_clear
    assert result.amount == 22000
    assert not read_receipt(text + "\nMakan di tempat").is_clear


@pytest.mark.parametrize("detail", [
    "Isi Ulang GoPay", "Isi Ulang Flazz", "Isi Ulang e-Money", "Isi Ulang BRIZZI",
    "Tambah Saldo", "Penambahan Saldo", "Tarik Saldo", "Penarikan Saldo", "Tarik Dana",
    "Cash out", "Withdrawal", "Pembatalan", "Pembatalan QRIS", "Pembatalan Pembayaran",
    "Kembali Dana Rp25.000", "Koreksi Kredit Rp25.000", "Terima Pembayaran",
    "Saldo Masuk Rp100.000", "Dana Diterima Rp50.000", "Terima Uang Rp75.000", "Pemasukan",
    "Terima Dana", "Terima Transfer", "Transfer Diterima", "Pembayaran Diterima",
    "Saldo Bertambah", "Dana Tunai", "Pinjam", "SPinjam", "Tenor 6x", "Cicilan 3x",
    "Batas pembayaran 18:00 WIB", "Payment deadline", "Nota Sementara", "Proforma",
    "Jika\nPembayaran gagal", "Jika\nPembayaran gagal, hubungi kami", "Bank Tarik",
    "Simpan bukti ini sebagai klaim error",
    "Metode Pembayaran: QRIS\nDapatkan cashback sekarang", "Kode baru tanpa arti",
])
def test_other_activity_or_unknown_line_overrides_payment(detail):
    assert not read_receipt(f"{PAID}\n{detail}").is_clear


@pytest.mark.parametrize("text", [
    "Transaksi Berhasil\nSPinjam\nTenor 6x\nTotal Rp1.200.000",
    "Rincian Pembayaran\nQRIS Rp50.000\nBatas pembayaran 18:00 WIB",
    "Rincian Pembayaran\nGoPay Rp25.000", "Nota Sementara\nQRIS 55.000",
    "Transaksi Berhasil\n28 Des 2026 14:00 WIB\nNominal Rp500.000\nNo. Ref 99887766",
    "Pembayaran QRIS Berhasil\nTotal Rp25.000\nMetode Pembayaran: QRIS\nDapatkan cashback sekarang",
    "Pembayaran Berhasil\nNama Asing\nTotal Rp25.000", "Kedai Biru\nQRIS Rp25.000",
    "Transfer Berhasil\nNominal Rp25.000", "Transaksi berhasil\nPenerima: Rani\nTotal Rp25.000",
    "Berhasil\nNominal transfer Rp25.000\nPenerima: Rani", "Transaksi berhasil\nTotal Rp25.000",
    "Pembayaran berhasil\nDapatkan Cashback Toko\nTotal 22000",
    "Pembayaran berhasil\nMerchant\nIf payment failed\nTotal 22000",
])
def test_purchase_and_payment_are_both_required(text):
    assert not read_receipt(text).is_clear


@pytest.mark.parametrize("detail", [
    "Merchant: Langit Cerah", "Penerima: Langit Cerah", "Toko: Langit Cerah",
    "Merchant\nLangit Cerah", "Langit Cerah", "BCA", "Metode pembayaran: GoPay", "",
    "Merchant: Langit QRIS", "No. Ref\nQRIS", "Promo QRIS", "Hubungi layanan QRIS",
    "Item: QRIS", "Terima kasih\nQRIS", "QRIS", "Sumber dana: QRIS",
    "Terima kasih\nPembayaran QRIS Berhasil", "Terima kasih\nMetode pembayaran: QRIS",
])
def test_only_a_shop_or_actual_qris_payment_can_save(detail):
    text = f"Pembayaran berhasil\nTotal Rp25.000\n{detail}"
    assert not read_receipt(text).is_clear


@pytest.mark.parametrize("text, shop", [
    ("Pembayaran QRIS berhasil\nMerchant: Langit Cerah", "Langit Cerah"),
    ("Pembayaran QRIS berhasil", None),
    ("Bukti Pembayaran QRIS\nLunas", None),
    ("Pembayaran berhasil\nMetode Pembayaran\nQRIS", None),
    ("Payment successful\nPayment method: QRIS\nMerchant: 茶 🌙", "茶 🌙"),
    ("Pembayaran berhasil\nMerchant: Langit Cerah\nQRIS Rp25.000", "Langit Cerah"),
    ("Pembayaran berhasil\nWarung Pagi\nBayar pakai GoPay", "Warung Pagi"),
    ("Pembayaran berhasil\nSalon Pagi", "Salon Pagi"),
    ("Pembayaran berhasil\nMerchant: Kursus Musik", "Kursus Musik"),
    ("Transfer berhasil\nPenerima: Bengkel Pagi", "Bengkel Pagi"),
    ("Pembayaran berhasil\nMerchant: Indomaret", "Indomaret"),
])
def test_shop_or_qris_payment_can_save(text, shop):
    result = read_receipt(f"{text}\nTotal Rp25.000")
    assert result.is_clear
    assert (result.amount, result.merchant) == (25000, shop)


@pytest.mark.parametrize("method", ["Bayar pakai QRIS", "Bayar QRIS", "Metode pembayaran: QRIS"])
def test_explicit_qris_method_after_total(method):
    assert read_receipt(f"Pembayaran berhasil\nTotal Rp25.000\n{method}").is_clear


@pytest.mark.parametrize("name", [
    "GO-PAY", "VA Shopee-Pay", "Link-Aja", "Grab-Pay", "VA AstraPay", "iSaku",
    "e-Toll", "JakLingko", "KMT", "DOKU Wallet", "Atome", "AdaKami", "JULO",
    "Kredit Pintar", "Easycash", "Danacita", "Go.Pay", "Shopee.Pay", "Link.Aja",
    "Grab.Pay", "Astra Pay", "i Saku", "e.Toll", "Tap.Cash", "Jak.Card", "e.Money",
])
def test_wallet_or_loan_name_blocks_even_qris(name):
    for label in ("", "Merchant: ", "Penerima: ", "Merchant\n"):
        text = f"Pembayaran QRIS berhasil\n{label}{name}\nTotal Rp25.000"
        assert not read_receipt(text).is_clear
    assert not read_receipt(f"Pembayaran QRIS berhasil\nToko {name}\nTotal Rp25.000").is_clear


def test_cash_and_change_cannot_turn_a_wallet_into_a_shop():
    text = "Pembayaran QRIS berhasil\nGO-PAY\nTotal Rp25.000\nTunai 30.000\nKembali 5.000"
    assert not read_receipt(text).is_clear


def test_confirmed_transfer_to_a_person_needs_review():
    result = read_receipt("Transfer Berhasil\nPenerima: Rani\nNominal transfer Rp25.000")
    assert not result.is_clear
    assert (result.amount, result.merchant) == (25000, "Rani")


@pytest.mark.parametrize("name", [
    "Sate Taichan Senayan", "Paket Internet Sakti 15GB", "Token Listrik Prabayar", "Langit Cerah",
])
def test_an_unlabelled_product_or_unknown_name_is_not_a_shop(name):
    result = read_receipt(f"Pembayaran berhasil\n{name}\nTotal Rp25.000")
    assert not result.is_clear
    assert result.merchant is None


@pytest.mark.parametrize("detail", [
    "Nama Pasien SINTIA", "Nama Penjual ASRI", "Pasien SINTIA", "Cashier DIMAS", "Petugas WAHYU",
    "Passenger NADIA", "From INTAN", "No HP 0812••••789", "Paid by RANI",
    "Pelayan MAWAR", "Pramuniaga KENARI", "Telp 0812••••789", "Kopi 0812••••789",
])
def test_private_details_are_never_merchants(detail):
    for prefix in ("", "Merchant: ", "Merchant\n", "Toko: "):
        result = read_receipt(f"Pembayaran berhasil\n{prefix}{detail}\nTotal Rp25.000")
        assert result.merchant is None
        if prefix:
            assert not result.is_clear


@pytest.mark.parametrize("name", [
    "Kopi 08 12 34 56 78", "Kopi 08●●12", "Kopi 08XX12", "Kopi 12.00",
    "Kopi WA 12", "Toko No. HP 08XX", "Warung Nomor HP 12", "Kedai +62 81 23",
    "Jl. Warung Bunga", "Jalan Toko Nila", "Kopi Ponsel Bima", "Toko Email Anita",
])
def test_spaced_and_masked_numbers_are_not_in_names(name):
    for prefix in ("", "Merchant: "):
        result = read_receipt(f"Pembayaran berhasil\n{prefix}{name}\nTotal Rp20.000")
        assert not result.is_clear
        assert result.merchant is None


@pytest.mark.parametrize("chunk", ["if,", "if.", "coba "])
def test_repeated_footer_is_fast(chunk):
    text = (chunk * 10000)[:10000]
    start = perf_counter()
    read_receipt(text)
    assert perf_counter() - start < 0.2


@pytest.mark.parametrize("target", [
    "Penerima: Flazz", "Merchant: e-Money", "Penerima: BRIZZI", "Merchant: TapCash",
    "Merchant: BNI TapCash Biru", "Penerima: VA JakCard", "Penerima: VA GoPay",
    "Penerima: Dompet DANA", "Merchant: Saldo OVO", "Penerima: ShopeePay Biru",
    "Merchant: VA LinkAja", "Merchant: Dompet GrabPay", "Penerima\nVA GoPay",
    "Merchant: VA_GoPay", "Penerima: Kartu eMoney", "Merchant: BCA Flazz",
])
def test_wallet_or_card_target_is_not_a_purchase(target):
    result = read_receipt(f"Transfer Berhasil\n{target}\nTotal Rp50.000")
    assert not result.is_clear
    assert result.merchant is None


@pytest.mark.parametrize("method", [
    "Bayar pakai GoPay", "DANA Rp25.000", "Metode pembayaran: OVO", "Flazz Rp25.000",
    "Bayar dengan Flazz", "Metode pembayaran: e-Money", "QRIS Rp25.000",
])
def test_wallet_or_card_can_pay_a_shop(method):
    result = read_receipt(f"{PAID}\n{method}")
    assert result.is_clear
    assert (result.merchant, result.amount) == ("Kedai Biru", 25000)


@pytest.mark.parametrize("bill", [
    "SPayLater", "GoPayLater", "Kredivo", "Akulaku", "Indodana", "Traveloka PayLater",
    "Home Credit", "BiruPayLater", "Pay Later",
])
def test_loan_bill_is_not_a_purchase(bill):
    assert not read_receipt(f"Pembayaran Berhasil\nMerchant: {bill}\nTotal Rp50.000").is_clear


@pytest.mark.parametrize("name", [
    "Barista Kopi Dimas", "Operator SPBU Hendra", "Staff Apotek Nina", "Owner Warung Budi",
    "Waiter Kopi Biru", "Waitress Kedai Biru", "Staf Toko Biru", "Dokter Apotek Biru",
    "Ke toko ini lagi ya!",
])
def test_roles_and_invitations_are_not_shops(name):
    result = read_receipt(f"Pembayaran Berhasil\n{name}\nTotal Rp25.000")
    assert not result.is_clear
    assert result.merchant is None


@pytest.mark.parametrize("ride", ["GrabBike Receipt", "Trip summary", "Gojek"])
def test_ride_destination_is_not_a_shop(ride):
    result = read_receipt(f"{ride}\nPayment Successful\nKe: Apotek Biru\nTotal IDR 16,000")
    assert not result.is_clear
    assert result.merchant is None


@pytest.mark.parametrize("detail", [
    "Kode Unik 345", "Cashback Rp2.000\n30 Nov 2026", "0001-01-01", "31 Des 1999",
])
def test_uncertain_amount_or_date_needs_confirmation(detail):
    assert not read_receipt(f"{PAID}\n{detail}").is_clear


@pytest.mark.parametrize("amount", ["Rp0.500", "IDR 01,500"])
def test_grouped_amount_cannot_start_with_zero(amount):
    assert not read_receipt(f"Pembayaran Berhasil\nToko Biru\nTotal {amount}").is_clear


@pytest.mark.parametrize("detail", [
    "Cashback Rp2.000\nTanggal transaksi 30 Nov 2026", "2000-01-01", "No. Ref 345",
])
def test_explicit_payment_details_stay_clear(detail):
    assert read_receipt(f"{PAID}\n{detail}").is_clear


@pytest.mark.parametrize("shop", ["Bakso Mini", "Soto Selatan", "Bubur Lemon", "Mie Bayam"])
def test_food_stall_after_success_is_a_shop(shop):
    result = read_receipt(f"Pembayaran Berhasil\n{shop}\nTotal Rp25.000")
    assert result.is_clear
    assert result.merchant == shop


@pytest.mark.parametrize("app", ["Tokopedia", "Shopee"])
def test_marketplace_header_keeps_the_actual_shop(app):
    result = read_receipt(f"{app}\n{PAID}")
    assert result.is_clear
    assert result.merchant == "Kedai Biru"


@pytest.mark.parametrize("target", ["Flazz", "GoPay", "DANA", "BRIZZI"])
def test_wallet_alone_after_success_is_not_a_shop(target):
    assert not read_receipt(f"Pembayaran Berhasil\n{target}\nTotal Rp50.000").is_clear


def test_balance_does_not_hide_the_payment_date():
    result = read_receipt(f"{PAID}\nSaldo Rp80.000\n27/12/26")
    assert result.is_clear
    assert result.spent_on == date(2026, 12, 27)
