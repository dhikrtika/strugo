import re
from collections import defaultdict
from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal
from functools import cache
from itertools import pairwise


@dataclass(frozen=True)
class Receipt:
    amount: int | None
    merchant: str | None
    spent_on: date | None
    is_clear: bool = False


def rx(pattern):
    return re.compile(pattern, re.I)


EMOJI = r"[\U0001F300-\U0001FAFF\ufe0f✅]"
TX_WORD = r"pembayaran|transaksi|payment|transaction"
MONEY = rx(
    rf"(?:rp\.?|idr)? *(?:([1-9][0-9]{{0,2}}(?:\.[0-9]{{3}})+)(?:,00)?|"
    rf"([1-9][0-9]{{0,2}}(?:,[0-9]{{3}})+)(?:\.00)?|([0-9]+)([.,]00)?)(?: *{EMOJI}+)?")
CURRENCY = rx(r"(?:rp\.?|idr)(?![a-z])")
GROUPED = re.compile(r"[.,][0-9]{3}(?!\d)")
BAD_NUM = re.compile(r"(?:^| )\d[\d.,]{2,}$")
MONTHS = {
    word[:length]: number for number, names in enumerate(
        "januari january/februari february/maret march/april/mei may/juni june/"
        "juli july/agustus august agt/september sept/oktober october/november/desember december".split("/"), 1
    ) for word in names.split() for length in (len(word), 3)}
DATE = rx(
    r"(?:(?:senin|selasa|rabu|kamis|jum'?at|sabtu|minggu|mon|tue|wed|thu|fri|sat|sun),? )?"
    r"(?:([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})|([0-9]{1,2})([./-]| )([0-9]{1,2}|[a-z]{3,9})\5([0-9]{4}|[0-9]{2}))"
    r"(?:(?:,? | • |-)(?:[01]?\d|2[0-3])[:.][0-5]\d(?:[:.][0-5]\d)?(?: (?:WIB|WITA|WIT|[AP]M|\d+\.\d+\.\d+))?)?")
DATE_HINT = rx(
    r"\b(?:19|20)\d{2}\b|\b\d{1,2}[./•-]\d{1,2}[./•-]\d{2,4}\b|"
    r"\b\d{1,2} (?:" + "|".join(month for month in MONTHS if len(month) == 3) + r")[a-z]*\b")
SUCCESS = rx(
    rf"(?:{EMOJI}| )*(?:(?:struk|bukti|status|{TX_WORD}|transfer|qris|qr|pesanan)[ :=]+){{0,4}}(?:(?:anda|is) )?"
    rf"(?:berhasil|sukses|lunas|paid|approved|disetujui|success(?:ful)?|completed|selesai)"
    rf"(?: (?:diproses|{TX_WORD}|with card))?(?:[!. ]|{EMOJI})*")
# Words that mean the receipt is not a completed expense.
BLOCKED = rx(
    # Skip single letters except the spaced OCR spelling of "dikembalikan".
    r"\b(?=\w\w|d )"
    r"(?:konfirmasi|masukkan pin|geser untuk bayar|lanjutkan pembayaran|bayar sekarang|pay now|payment required|"
    r"dp|uang muka|down payment|cicilan|angsuran|install?ment|"
    r"\w*pay[ .-]?later|kredivo|akulaku|indodana|home ?credit|kasbon|tenor|s?pinjam\w*|loan|dana tunai|"
    r"atome|ada[ .-]?kami|julo|kredit[ .-]?pintar|easy[ .-]?cash|dana[ .-]?cita|"
    r"pembatalan|kembali dana|koreksi kredit|batas pembayaran|payment deadline|nota sementara|proforma|"
    r"isi ulang|(?:tambah|penambahan) saldo|(?:tarik|penarikan) (?:saldo|dana)|cash ?out|withdrawal|"
    r"terima (?:uang|dana|transfer|pembayaran)|(?:dana|transfer|pembayaran|uang|qris) diterima|saldo (?:masuk|bertambah)|"
    r"pemasukan|incoming|refund(?:ed)?|pengembalian|reversal|void|retur|top[ -]?up|isi saldo|"
    # OCR can break the word in the middle of a refund notice.
    r"(?:dana|uang|saldo) (?:sudah|telah) k ?e ?m ?b ?a ?l ?i|d ?i ?k ?e ?m ?b ?a ?l ?i ?k ?a ?n|kembali ke saldo|"
    r"saldo berhasil ditambahkan|(?:tarik|penarikan) tunai|setor(?:an| tunai)|pencairan|gaji|"
    r"(?:dana|uang|transfer) masuk|diterima dari|menerima uang|"
    r"gagal|(?:di)?batal(?:kan)?|menunggu|menanti|pending|failed|unsuccessful|(?:di|ter)tunda|ditangguhkan|"
    r"dalam (?:proses|verifikasi)|(?<!tanggal )k[ea]daluw?arsa|expired|cancell?ed|^cancel$|ditolak|declined|denied|"
    r"(?<!berhasil )diproses|unpaid|belum|tidak|not|false|time ?out|perlu (?:dibayar|pembayaran)|deferred|"
    r"masih (?:berjalan|terbuka)|rejected|(?:silakan|harap) bayar|(?:lakukan|selesaikan|ulangi) pembayaran|"
    r"bayar sebelum|jika pembayaran berhasil)\b")
ADVICE = rx(
    r"(?:(?:hubungi kami|coba lagi|call us) )?(?:jika|apabila|bila|kalau|if) (?:your )?"
    r"(?:pembayaran|transaksi|payment) (?:masih |is )?(?:gagal|dibatalkan|ditolak|tertunda|failed|rejected)"
    r"(?:, (?:hubungi kami|cek saldo|periksa saldo|cek riwayat|call us))?")
SHOP = rx(
    r"\b(?:warung|kedai|toko|kopi|coffee|kafe|kantin|kios|bakmi|bakso|soto|bubur|mie|mi ayam|"
    r"rumah makan|angkringan|mart|apotek|laundry|bakery|fotokopi|warteg|depot|parkir|parking|spbu|tea house|indomaret|alfamart|familymart|"
    r"super indo|pertamina|solaria|marugame udon|yoshinoya|goride|transjakarta|martabak|bengkel|salon|kursus)\b")
PRIVATE = rx(
    r"\b(?:barista|waiter|waitress|operator|staff?|owner|dokter|"
    r"pasien|petugas|pelayan|pramuniaga|cashier|passenger|from|paid by|(?:no\.?|nomor) ?hp|telp|phone|pemesan|"
    r"pelanggan|customer|payer|buyer|pembeli|pembayar(?!an)|penumpang|driver|kurir|mitra pengemudi|pengantar|"
    r"kasir|pengirim|pengguna|pemilik|pemegang|member|nasabah|pendaftar|pengaju|atas nama|a\.? *n\b|"
    r"diantar oleh|dibayar oleh|dikirim ke|tujuan|titik jemput|alamat|patokan|akun|rek(?:ening)?\b|telepon|"
    r"penerima|nama\b|kartu|catatan|pesan|memo|keterangan|dari\b|sender|wa\b|penanggung jawab|"
    r"jalan\b|jln?\.?\b|ponsel|email|handphone|kontak)")
STORED_VALUE = (
    r"flazz|e[ .-]?(?:money|wallet|toll)|brizzi|tap[ .-]?cash|jak[ .-]?(?:card|lingko)|kmt|"
    r"ovo|(?:go|shopee|grab|astra)[ .-]?pay|dana|link[ .-]?aja|i[ .-]?saku|sakuku|doku(?:[ .-]?wallet)?")
WALLET_OR_CARD = rx(rf"\b(?:{STORED_VALUE})\b")
METHODS = (
    r"qris|kartu(?: debit| kredit)?|(?:debit|credit) card|debit(?: bca)?|"
    rf"ovo cash|{STORED_VALUE}|bca|mandiri|bri|bni|seabank")
TENDER = rx(
    rf"(?:(?:di)?bayar (?:dengan |via |pakai |menggunakan )?|paid (?:with |by )?)?"
    rf"({METHODS})(?=$|[ :=–—]|rp|idr)[ :=–—]*(.*)")
RIDE = rx(r"grab(?:bike)?(?: receipt)?|gojek|goride|trip summary")
HEADER = rx(
    r"tokopedia|shopee|gojek|gofood|grab(?:food|bike|pay)?(?: receipt)?|shopeefood|bca mobile|brimo|m-bca|livin' mandiri|"
    r"(?:bukti|struk|rincian|detail) (?:pembayaran|transaksi|bayar|penjualan|pesanan)(?: qris)?|"
    r"(?:pembayaran|bayar) qris|trip summary|terima kasih|kartu (?:[*x•#]+ ?)?[0-9]{4}|"
    r"total[ :=]+(?:(?:items?|qty)[ :=]+\d{1,3}|\d{1,3} (?:items?|qty))")
# Only count familiar item lines with a quantity or price we can verify.
ITEM = rx(r"(?:(\d{1,3}) *[x×] )?(roti|teh|latte|pena|nasi|soto) (?:(\d{1,3}) *[x×] )?(.+)")
LABELS = {
    "reference": r"(?:no\.?|nomor|kode) (?:ref(?:erensi)?|pesanan|kartu|pembayaran|booking|transaksi|nmid)|"
                 r"ref(?:erence|erensi)?(?: number)?|transaction id|id transaksi|merchant (?:id|number)|nmid",
    "merchant": r"nama toko|toko(?=$| *[:=–—]| - )|(?:nama )?merchant|(?:di)?bayar ke|paid to",
    "recipient": r"(?:nama )?penerima(?! barang)|beneficiary|kepada|ke",
    "other_date": r"(?:tanggal |waktu )?(?:cetak|pengiriman|pengantaran|kedaluwarsa|kadaluarsa)|"
                  r"(?:(?:promo:?|voucher|kupon|masa) )?berlaku (?:sampai|hingga|s/d)|valid until|expiry date",
    "uncertain": r"kode unik|detail kartu|harga item|sisa saldo \d",
    "date_heading": r"tanggal (?:jatuh tempo|promo|akhir promo|lahir)|"
                    r"delivery (?:estimate|eta)|waktu kedatangan|batas (?:pembayaran|penukaran voucher|pemakaian)|payment deadline|"
                    r"jatuh tempo|masa berlaku(?: voucher)?|pengambilan barang|jadwal berikutnya|diskon berakhir",
    "unit": r"harga satuan",
    "tx": r"(?:tanggal|tgl\.?) (?:transaksi|pembayaran|pesanan)|waktu transaksi|(?:transaction|payment) date",
    "date": r"(?:info )?(?:tanggal|tgl\.?|waktu)|date|time",
    "method": r"metode pembayaran|payment method",
    "source": r"sumber dana",
    "cashback": r"(?:bonus )?cashback",
    "balance": r"(?:sisa |your )?(?:saldo|balance)(?: (?:awal|akhir|tersisa|kamu))?|"
               r"koin shopee didapat|(?:kamu )?hemat|(?:limit|batas) harian",
    "points": r"(?:jumlah )?poin(?: anda)?|koin(?: shopee)?",
    "tax": r"(?:nilai )?(?:pajak|ppn|pb1|tax)",
    "discount": r"(?:total )?(?:diskon(?: member)?|discount|potongan(?: diskon| member| ongkir)?|voucher|promo|kupon)",
    "fee": r"(?:total )?biaya(?: admin| layanan| transfer| ongkir| aplikasi| penanganan)?|"
           r"(?:(?:service|delivery|admin) )?fee|service charge|admin|service|(?:tambahan )?tip|"
           r"ongkir|ongkos kirim|shipping cost|delivery|pembulatan",
    "remaining": r"sisa(?: tagihan)?",
    "cash": r"(?:uang |bayar )?tunai|cash",
    "change": r"(?:uang )?kembali(?:an)?(?: tunai)?|change",
    "paid": r"paid amount|amount paid|(?:total )?(?:dibayar|paid)",
    "total": r"grand total|total bayar|jumlah bayar|total akhir|total(?: (?:pembayaran|transaksi|belanja|tagihan|makanan|due))?|"
             r"order total|tarif(?: parkir)?|payment total|harga makanan",
    "payment": r"bayar",
    "count": r"jumlah(?: pembayaran)?",
    "nominal": r"nominal(?: transfer)?|amount",
    "subtotal": r"sub ?total",
}
LABEL_PATTERN = "|".join(f"(?P<{kind}>{word})" for kind, word in LABELS.items())
LABEL = rx(rf"(?:{LABEL_PATTERN})(?=$|[ :=–—]|(?:rp|idr)\.? *\d)")
AMOUNTS = {"total", "paid", "payment", "plain", "count", "nominal", "subtotal", "unit",
           "cash", "change", "tender", "qris", "remaining"}


def parse_amount(value, *, payment=False):
    match = MONEY.fullmatch(value)
    if not match or (match[4] and not CURRENCY.match(value)):
        return None
    # Rp can precede a phone number too. Keep short, padded currency amounts.
    if payment and match[3] and (value.startswith("0") or re.match(r"0\d{7}|628\d{5}", match[3])):
        return None
    digits = (match[1] or match[2] or match[3]).replace(".", "").replace(",", "").lstrip("0")
    if len(digits) <= 10 and int(digits or 0) <= 1_000_000_000:
        return int(digits or 0)


def parse_date(value):
    match = DATE.fullmatch(value)
    if not match:
        return None
    year, month, day, first, _, middle, last = match.groups()
    if first:
        day = first
        month = middle if middle.isdecimal() else MONTHS.get(middle.lower(), 0)
        year = "20" + last if len(last) == 2 else last
    try:
        return date(int(year), int(month), int(day))
    except ValueError:
        return None


def valid_name(value, *, allow_transfer=False):
    if not value.isprintable() or re.search(r"[:=/@*•●#+!]|xx|\d[.,]\d", value, re.I):
        return False
    words = value.replace("_", " ")
    station = re.fullmatch(r"[A-Za-z ]*SPBU \d{2}-\d{5}", value, re.I)
    if not station and sum(char.isdigit() for char in value) > 2:
        return False
    return (
        any(char.isalpha() for char in value)
        and not PRIVATE.search(words) and not DATE_HINT.search(value)
        and not CURRENCY.search(value) and not HEADER.fullmatch(value) and not SUCCESS.fullmatch(value)
        and not WALLET_OR_CARD.search(words)
        and not TENDER.fullmatch(value) and not LABEL.match(value) and not ADVICE.fullmatch(value)
        and (allow_transfer or not re.search(r"\btransfer\b", value, re.I))
        and not re.search(r"\b(?:total|transaksi|status|metode|pembayaran|jumlah|bank|cashback|promo)\b",
                          value, re.I)
    )


def classify(line):
    if SUCCESS.fullmatch(line):
        return "success", line
    if parse_date(line):
        return "date", line
    if re.fullmatch(r"08[0-9]{8,11}", line):
        return "private", line
    if MONEY.fullmatch(line):
        return "plain", line
    if HEADER.fullmatch(line):
        return "header", line
    if match := TENDER.fullmatch(line):
        return ("qris" if match[1].lower() == "qris" else "tender"), match[2]
    if match := LABEL.match(line):
        return match.lastgroup, line[match.end():].lstrip(" :=–—")
    if PRIVATE.match(re.sub("^nama ", "", line, flags=re.I)):
        return "private", line
    if (match := ITEM.fullmatch(line)) and MONEY.fullmatch(match[4]):
        return "item", line
    if SHOP.search(line) and valid_name(line):
        return "shop", line
    if line.lower().endswith(" sisa saldo"):
        return "balance", line[:-len(" sisa saldo")]
    return "unknown", line


def pair_columns(lines):
    # OCR can put several labels first, followed by a column of their values.
    rows = list(map(cache(classify), lines))
    index = 0
    while index < len(rows):
        kind, value = rows[index]
        if kind in ("tender", "qris") and not value and (index + 1 == len(rows) or rows[index + 1][0] != "plain"):
            kind, value = "header", lines[index]
        if value:
            yield kind, value
            index += 1
        else:
            start = index
            while index < len(rows) and not rows[index][1]:
                if index > start and rows[index][0] == "qris" and rows[start][0] == "method":
                    break
                index += 1
            end = index + (index - start)
            if end > len(rows):
                yield "invalid", ""
                return
            for (label, _), raw in zip(rows[start:index], lines[index:end]):
                if index - start > 1 and (label in ("merchant", "recipient") and not valid_name(raw)
                                          or label == "reference" and not known_detail(label, raw)):
                    yield "invalid", ""
                else:
                    yield label, raw
            index = end


def read_shop(rows, *, for_review=False):
    labels = {value.removeprefix("- ") for kind, value in rows if kind in ("merchant", "recipient")}
    shops = [value for kind, value in rows if kind == "shop"]
    recipient = any(kind == "recipient" for kind, _ in rows)
    if recipient and any(RIDE.fullmatch(value) for kind, value in rows if kind in ("header", "shop")):
        return None, False
    if labels:
        name = next(iter(labels))
        if len(labels) == 1 and valid_name(name, allow_transfer=for_review and not recipient):
            return name, not shops
    elif len(shops) == 1:
        index = rows.index(("shop", shops[0]))
        if index == 0 or rows[index - 1][0] == "success":
            return shops[0], True
    return None, not labels and not shops


def ambiguous_heading(kind, value):
    if kind == "cashback":
        return True
    if kind == "reference":
        return not known_detail(kind, value)
    return re.match(r"masa|promo|estimasi|batas|jatuh|delivery|pesan(?: tanpa nilai)?[: -]*$|s/d|\d+:\d+", value, re.I)


def read_date(rows):
    dates = {"tx": set(), "date": set(), "other_date": set()}
    valid = True
    for index, (kind, value) in enumerate(rows):
        if kind not in dates:
            continue
        day = parse_date(value)
        if not day or day.year < 2000 or (kind == "date" and index and ambiguous_heading(*rows[index - 1])):
            valid = False
        else:
            dates[kind].add(day)
    possible = dates["tx"] | dates["date"]
    preferred = dates["tx"] or possible
    day = next(iter(preferred)) if len(preferred) == 1 else None
    return day, valid and len(possible) <= 1 and (day is not None or not dates["other_date"])


def known_detail(kind, value, total=None):
    if kind == "private":
        return bool(re.fullmatch(
            r"(?:nama )?(?:kasir|driver|pembayar|pemilik rekening|pengguna|mitra pengemudi|atas nama|diantar oleh)"
            r":? [a-z][a-z .'-]*", value, re.I))
    if kind in ("method", "source"):
        return bool(re.fullmatch(rf"(?:saldo )?(?:{METHODS}|tunai|cash|saldo|card)", value, re.I))
    if kind == "reference":
        return bool(re.fullmatch(r"[\w-]+", value) and not CURRENCY.search(value) and not DATE_HINT.search(value))
    if kind == "points":
        # A currency amount or a points count equal to the total may be a payment.
        points = parse_amount(value)
        return points == 0 or (points not in (None, total) and not CURRENCY.match(value))
    if kind in ("balance", "cashback"):
        return parse_amount(value) is not None
    if kind in ("fee", "discount", "tax"):
        return not parse_date(value)
    return kind in AMOUNTS or kind in {
        "header", "success", "merchant", "recipient", "shop", "item", "tx", "date", "other_date"}


def has_qris_payment(rows):
    before_amount = True
    for kind, value in rows:
        text = value.lower()
        if kind == "header" and text == "terima kasih":
            return False
        if kind == "qris" or (kind == "method" and text == "qris"):
            return True
        # A bare QRIS below the total may just be a footer.
        if kind == "header" and "qris" in text:
            if before_amount or text.startswith(("bayar ", "dibayar ", "paid ")):
                return True
        if kind == "success" and "qris" in text:
            return True
        if kind in AMOUNTS:
            before_amount = False
    return False


def has_purchase(rows, lines, name):
    kinds = {kind for kind, _ in rows}
    shop = bool(name and SHOP.search(name))
    if any(re.search(r"\btransfer\b", line, re.I) for line in lines):
        success = any(kind == "success" and "transfer" in value.lower() for kind, value in rows)
        return shop and success and bool(kinds & {"recipient", "merchant"})
    if "recipient" in kinds:
        return shop
    if not shop and not has_qris_payment(rows):
        return False
    if name:
        return True
    if any(WALLET_OR_CARD.fullmatch(line) for line in lines):
        return False
    return {"cash", "change"} <= kinds or any(kind in ("success", "header") and re.search(
        r"\b(?:pembayaran|payment|qris|penjualan)\b", value, re.I) for kind, value in rows)


def item_total(value):
    before, _, after, price = ITEM.fullmatch(value).groups()
    if not (before and after) and (amount := parse_amount(price)):
        return int(before or after or 1) * amount


def add_adjustment(numbers, kind, value):
    # A total before a fee or discount becomes the starting price.
    if kind == "tax" and re.fullmatch(r"[0-9]{1,2}(?:[.,][0-9]{1,2})?%", value):
        numbers["base"].extend(numbers.pop("total", []))
        numbers["percent"].append(Decimal(value[:-1].replace(",", ".")))
        return True
    sign = r"^[-−] ?" if kind == "discount" else r"^\+ ?"
    amount = parse_amount(re.sub(sign, "", value))
    if amount is None or (amount and numbers["tender"]):
        return False
    if amount:
        # Keep the printed total for review when tax follows cash and change.
        if kind != "tax" or not numbers["change"]:
            numbers["base"].extend(numbers.pop("total", []))
        numbers["adjustment"].append(-amount if kind == "discount" else amount)
    return True


def read_numbers(rows):
    numbers = defaultdict(list)
    previous = None
    for kind, value in rows:
        if kind == "invalid" or (kind == "unknown" and (CURRENCY.search(value) or BAD_NUM.search(value))):
            return None
        if kind == "item":
            if numbers["total"] or not (amount := item_total(value)):
                return None
            numbers["item"].append(amount)
        elif kind in ("fee", "discount", "tax"):
            if not parse_date(value) and not add_adjustment(numbers, kind, value):
                return None
        elif kind in AMOUNTS:
            if kind == "count" and not CURRENCY.match(value):
                kind = "quantity"
            payment = kind not in ("quantity", "unit", "cash", "change", "remaining")
            amount = parse_amount(value, payment=payment)
            if amount is None or (not amount and kind not in ("remaining", "change")):
                return None
            if kind == "plain" and (not CURRENCY.match(value) or previous == "unknown"):
                return None
            if kind in ("tender", "qris") and not (CURRENCY.match(value) or GROUPED.search(value)):
                return None
            if kind == "nominal" and not (CURRENCY.match(value) or GROUPED.search(value)):
                kind = "base"
            key = {"paid": "total", "count": "nominal", "payment": "tender", "qris": "tender"}.get(kind, kind)
            numbers[key].append(amount)
        previous = kind
    return numbers


def matches_total(numbers, total):
    base = numbers["base"] + numbers["nominal"] + numbers["subtotal"]
    if numbers["item"]:
        base.append(sum(numbers["item"]))
    if numbers["unit"] or numbers["quantity"]:
        if len(numbers["quantity"]) != 1 or len(numbers["unit"]) != 1:
            return False
        base.append(numbers["quantity"][0] * numbers["unit"][0])
    if (numbers["item"] or numbers["subtotal"]) and not numbers["total"]:
        return False
    if len(set(base)) > 1 or sum(numbers["remaining"]):
        return False
    if not base:
        return not numbers["percent"] and not numbers["adjustment"]
    expected = base[0] + sum(numbers["adjustment"])
    return total * 100 == expected * 100 + base[0] * sum(numbers["percent"])


def read_payment(rows):
    numbers = read_numbers(rows)
    if numbers is None:
        return None, False
    kinds = {kind for kind, _ in rows}
    cash, change, tenders = numbers["cash"], numbers["change"], numbers["tender"]
    proof = bool(kinds & {"success", "paid"} or (cash and change))
    if (not proof and not kinds & {"tender", "qris"}) or (numbers["unit"] and not numbers["quantity"]):
        return None, False
    if numbers["plain"] and (len(numbers["plain"]) > 1 or numbers["total"] or numbers["nominal"] or tenders):
        return None, False
    if numbers["adjustment"] or numbers["percent"]:
        choices = numbers["total"] or tenders
    else:
        choices = numbers["total"] or numbers["plain"] or numbers["nominal"] or numbers["subtotal"] or tenders
    if len(set(choices)) != 1:
        return None, False
    total = choices[0]
    if tenders and (cash or change or sum(tenders) != total or ("payment" in kinds and len(tenders) > 1)):
        return None, False
    if change and (len(cash) != 1 or len(change) != 1 or cash[0] - change[0] != total):
        return (total if numbers["plain"] else None), False
    return total, proof and matches_total(numbers, total) and (not cash or bool(change) or cash == [total])


CONTROLS = re.compile(r"[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff]")
OCR_SPACED = re.compile(r"\b(?:[a-zA-Z][ .-]+){2,}[a-zA-Z]\b")
# The rules below only decide which fields of an unclear receipt can be shown for review.
NOT_PAID = rx(
    BLOCKED.pattern + r"|\b(?:(?:di|ke|ter?)?(?:refund|cancel|void|retur|revers|reject)\w*|(?:di|ter)?batal(?:kan)?|"
    r"tertolak|(?:di|ter)(?:tahan|jadwal\w*)|charge ?back|timed?[ -]?out|bukan(?: [a-z]+)? bukti|"
    r"fail(?:ure|ing)?|processing|in progress|declining|aborted|incomplete|on hold|disputed|overdue|error|"
    rf"(?:{TX_WORD}|(?:di)?bayar) sebagian|open bill|split bill|patungan|bagi tagihan)\b")
STATUS_ROW = rx(rf"\W*(?:(?:{TX_WORD}|pesanan|order|info) )?status\b|.*\bdana(?: [a-z]+)? ?kembali\b")
NO_NAME = rx(
    r"(?:(?:data|info(?:rmasi)?|merchant|toko) )?(?:(?:tidak|tak|belum|tanpa|no|not|sedang)\b.*|proses|"
    r"kosong|nihil|tiada|anonim|anonymous|unknown|none|null|nil|n[. ]?a|empty|blank|missing|tbd|"
    r"un(?:available|listed|named|specified))")
CLOCK = rx(r"(?:pukul )?(?:[01]?\d|2[0-3])[:.][0-5]\d(?:[:.][0-5]\d)?(?: wi(?:b|ta|t)| [ap]m)?")
REVIEW_DATE = rx(rf"(?<!\d){DATE.pattern}(?!\d)")
CONTACT = rx(
    r"(?:(?:hubungi )?(?:wa|telp|telepon|phone|no\.? hp)[: ]+)?"
    r"(?:\+?62[ -]?|0)8[1-9]\d(?:\d{6,9}|[ .•-]\d{3,4}[ .•-]\d{3,4})(?: \(wa\))?|"
    r"(?:telp|telepon|phone)[: ]+(?:\(0[2-79]\d\)|0[2-79]\d)[ -]?(?:\d{7,8}|\d{3,4} \d{4})(?: \(wa\))?|"
    r"npwp[ .:]+\d{2}\.?\d{3}\.?\d{3}\.?\d-?\d{3}\.?\d{3}")
NUMBERED_ID = rx(r"(?:terminal id|struk|no\.? (?:struk|antrian|antrean))[: ]+\d+")
REFERENCE_ID = re.compile(r"[A-Za-z][\w-]*|\d+(?:-\d+)*|[A-Z]{1,2} \d{1,15}")
BARE_ID = rx(rf"(?:0\d+|\d{{7,}})(?: *{EMOJI}+)?")
PAYMENTS = AMOUNTS - {"count", "unit", "cash", "change", "remaining"}

# Extra QRIS labels are for review only. Keep the original rows for the save decision.
DETAIL_ID = rx(
    r"(?:rrn(?: \(retrieval reference number\))?|merchant pan|no\.? referensi qris)[: ]+\d+|"
    r"(?:id merchant(?: \(mid\))?|terminal id|id terminal|no\.? resi */ *trx id|reff? id)[: ]+[a-z0-9-]+|"
    r"order id[: ]+ord-\d+|no\.? referensi[: ]+\d+qrs\d+")
DETAIL = rx(
    r"bri */ *brimo|biaya termasuk ppn \(apabila dikenakan/ada\)|jenis transaksi[: ]+(?:qris bayar|pembayaran qris)|"
    r"(?:sumber dana|no\.? rekening)[: ]+(?:[a-z ]{1,40} -? ?)?\d{0,6} ?(?:[*x•]{2,8} ?){1,3}\d{2,4}|"
    r"lokasi[: ]+[a-z .'-]{2,50}, *\d{5}, *id|layanan pelanggan ovo[: ]+1-\d{3}-\d{3}|"
    r"ovo points didapat[: ]+\+\d+ points|gopay coins[: ]+\+\d+")
NOT_SHOP = rx(r"(?:halo|nama sumber dana|pengakuisisi|acquirer|id merchant|merchant pan|terminal id|rrn|bank)\b")
EXTRA_LABEL = rx(
    r"(?:status(?: transaksi)?|nama sumber dana|no\.? rekening|rrn(?: \(retrieval reference number\))?|"
    r"merchant pan|id merchant(?: \(mid\))?|terminal id|id terminal|no\.? resi */ *trx id|"
    r"no\.? referensi qris|order id|lokasi|ovo points didapat|layanan pelanggan ovo|jenis transaksi) *:?")
REVIEW_LABEL = rx(
    r"(?:(?P<total>nominal */ *total bayar)|(?P<nominal>nominal transaksi)|(?P<subtotal>harga(?: */ *pembelian)?)|"
    r"(?P<fee>biaya(?: admin| transaksi)?)|(?P<discount>diskon|voucher)|(?P<coins>koin shopee|gopay coins)|"
    r"(?P<generic>tanggal(?: *& *waktu)?)|(?P<clock>jam|waktu))(?=$|[: ])[: ]*")
POINT_LABELS = r"(?:sumber (?:dana|pembayaran)|metode(?: bayar| pembayaran)?|payment method|pakai|tukar)"
POINT_LABEL = rx(rf"{POINT_LABELS}[ :=–—]*")
POINT_SOURCE = rx(rf"{POINT_LABELS}[ :=–—].*\b(?:points?|\w*poin|coins|koin)\b")
METHOD_LABEL = r"(?:(?:jenis|tipe|metode)(?: transaksi| pembayaran)?|sumber dana|payment method)[: ]+"
REVIEW_QRIS = rx(
    rf"(?:{METHOD_LABEL}(?:\w.* )?|(?:struk|transaksi|pembayaran|no\.? referensi)(?: via| dengan)? )qris\b|nmid\b")
SEND_MONEY = rx(
    rf"(?:{METHOD_LABEL})?(?:bi[ -]?fast|kirim (?:uang|dana)|pindah dana|uang (?:terkirim|berhasil dikirim))\b")
GENERIC_SUCCESS = rx(
    rf"(?:{EMOJI}| )*(?:status[: ]+)?(?:(?:transaksi|transaction)[: ]+)?(?:anda )?"
    r"(?:berhasil|sukses|selesai|success(?:ful)?|completed)\b")
REVIEW_SHOP = rx(r"\b(?:cell|cafe|resto(?:ran)?|barbershop)\b")
STATUS_PREFIX = rx(r"^status transaksi(?=$|[: ])[: ]*")
METHOD_VALUE = rx(rf"(?:(?:saldo|bank) )?(?:{METHODS})(?: / QRIS)?")


def review_row(line):
    if line.lower() == "ovo points" or POINT_SOURCE.match(line):
        return "invalid", line
    if (DETAIL_ID.fullmatch(line) or DETAIL.fullmatch(line)) and not CURRENCY.search(line):
        return "detail", line
    if NOT_SHOP.match(line):
        return "unknown", line
    if match := REVIEW_LABEL.match(line):
        kind, value = match.lastgroup, line[match.end():]
        if kind == "coins":
            signed = re.fullmatch(r"[-−] ?\d{1,6}", value) or re.match(r"[-−] ?(?:rp|idr)", value, re.I)
            return ("discount" if signed else "invalid"), value
        if not value or kind in ("total", "nominal", "subtotal") or (kind == "clock" and CLOCK.fullmatch(value)):
            return kind, value
        if kind == "generic" and DATE.fullmatch(stamp := value.replace(" - ", " ")):
            return "generic", stamp
        if kind in ("fee", "discount") and re.match(r"[-−+]? *(?:rp|idr)", value, re.I):
            return kind, value
    kind, value = classify(STATUS_PREFIX.sub("Status: ", line))
    if kind == "tx" and re.match(r"(?:tanggal|tgl\.?) pesanan\b", line, re.I):
        return "other_date", value
    return ("invalid" if kind in ("fee", "discount") and value else kind), value


def can_join(kind, after):
    if LABEL.fullmatch(after) or EXTRA_LABEL.fullmatch(after) or REVIEW_LABEL.fullmatch(after):
        return False
    return (kind in ("detail", "success", "clock")
            or kind in ("merchant", "recipient") and (" " in after or SHOP.search(after))
            and valid_name(after, allow_transfer=kind == "merchant")
            or kind == "reference" and REFERENCE_ID.fullmatch(after)
            or kind in ("source", "method") and METHOD_VALUE.fullmatch(after)
            or kind in ("generic", "date", "tx", "other_date") and DATE.fullmatch(after.replace(" - ", " "))
            or (kind in AMOUNTS or kind in ("fee", "discount")) and MONEY.fullmatch(after.lstrip("+-− ")))


def review_rows(lines):
    # Keep unmatched labels visible. Never infer a column of values in an unclear receipt.
    parse = cache(review_row)
    source = pairwise([*lines, ""])
    pending = False
    for line, after in source:
        kind, value = parse(line)
        label = not value or EXTRA_LABEL.fullmatch(line) or POINT_LABEL.fullmatch(line)
        if after and label:
            joined = f"{line} {after}"
            candidate, field = parse(joined)
            if candidate == "invalid" and POINT_LABEL.fullmatch(line):
                kind = "invalid"
            elif (not pending or candidate == "detail") and can_join(candidate, after):
                next(source)
                line, kind, value = joined, candidate, field
                label = False
        pending = label and kind not in ("tender", "qris")
        yield line, ("header", line) if kind in ("tender", "qris") and not value else (kind, value)


def collapse_ocr_spacing(text: str) -> str:
    return OCR_SPACED.sub(lambda match: re.sub(r"[ .-]+", "", match.group(0)), text)


def read_receipt(text: str, *, for_review=False) -> Receipt:
    def normalized_rows(text):
        return [" ".join(line.split()) for line in text.splitlines() if line.strip()]

    spaced, count = CONTROLS.subn(" ", text)
    lines = normalized_rows(spaced)
    receipt = _read_receipt(lines, for_review)
    if not count or lines == (other := normalized_rows(CONTROLS.sub("", text))):
        return receipt
    # Spaces keep digits apart, but can hide words like REFUND.
    joined = _read_receipt(other, for_review)
    clear = (receipt.is_clear and joined.is_clear and receipt.amount == joined.amount
             and receipt.spent_on == joined.spent_on)
    if for_review and not clear:
        return Receipt(receipt.amount if receipt.amount == joined.amount else None,
                       receipt.merchant if receipt.merchant == joined.merchant else None,
                       receipt.spent_on if receipt.spent_on == joined.spent_on else None)
    return replace(receipt, is_clear=clear)


def has_unpaid_status(lines):
    # A word with spaced letters can stand next to another one or continue on the next line.
    joined = collapse_ocr_spacing(" ".join(lines))
    lines = [collapse_ocr_spacing(STATUS_PREFIX.sub("Status: ", line).strip()) for line in lines]
    if any(NOT_PAID.search(text) for text in {joined, " ".join(lines)}):
        return True
    for line, after in zip(lines, lines[1:] + [""]):
        plain = line.strip(" -*•>()[]")
        if STATUS_ROW.match(line) and not SUCCESS.fullmatch(plain) and not SUCCESS.fullmatch(f"{plain} {after}"):
            return True
    return False


def is_shop_name(name, has_recipient):
    plain = collapse_ocr_spacing(name).strip(" .-()[]")
    if NOT_SHOP.match(plain) or EXTRA_LABEL.fullmatch(plain) or REVIEW_LABEL.fullmatch(plain):
        return False
    # "Toko tidak ditemukan" is not a shop, but "Tanpa Batas Coffee" is.
    if NO_NAME.fullmatch(plain) and not SHOP.search(re.sub(r"\btoko\b", "", name, flags=re.I)):
        return False
    return bool(SHOP.search(name)) or not (has_recipient or NOT_PAID.search(plain))


def review_fields(lines, rows, shop):
    payments = [(kind, "" if kind == "unknown" else value) for kind, value in rows]
    # A QRIS total is final even if OCR put it before the price and adjustments.
    payments.sort(key=lambda row: row[0] in ("total", "paid"))
    amount, paid = read_payment(payments)
    dates = set()
    safe_above = True
    safe_id = success = payment = False
    previous = None
    for line, (kind, value) in zip(lines, rows):
        if (kind == "clock" and value) or CLOCK.fullmatch(line):
            continue
        digits = any(char.isdigit() for char in line)
        previous_safe = safe_above or (kind == "generic" and safe_id)
        allow_id = previous not in ("date_heading", "unknown", "invalid")
        previous = kind
        safe_above = safe_id = False
        if kind == "success":
            success = safe_above = True
        elif kind in PAYMENTS and not BARE_ID.fullmatch(value) and (number := parse_amount(value)):
            payment = True
            # matches_total checks the starting price plus fees minus discounts.
            if number != amount and kind not in ("nominal", "subtotal"):
                amount = None
            safe_above = kind not in ("plain", "subtotal")
        elif kind in ("fee", "discount", "detail") or (kind == "date_heading" and not digits):
            safe_id = allow_id and bool(DETAIL_ID.fullmatch(line))
        elif NUMBERED_ID.fullmatch(line) or (kind == "reference" and REFERENCE_ID.fullmatch(value)
                                            and not CURRENCY.search(value) and not DATE_HINT.search(value)):
            safe_id = allow_id and not re.search(r"\b(?:booking|pesanan)\b", line, re.I)
        elif kind in ("tx", "generic", "date", "other_date", "date_heading") or DATE.fullmatch(line):
            # A whole date can have an impossible day. A trailing number is a separate risk.
            stamp = DATE.fullmatch(value)
            month = stamp and stamp[6]
            unknown_month = month and month.isalpha() and month.lower() not in MONTHS
            complete = stamp and not unknown_month and not re.search(r" \d+\.\d+\.\d+$", value)
            if not complete and digits:
                amount = None
            day = parse_date(value) if complete else None
            trusted = kind == "tx" or ((kind == "generic" or line == value) and previous_safe)
            dates.add(day if trusted and day and day.year >= 2000 else None)
        elif not CONTACT.fullmatch(line):
            safe_id = kind in ("source", "method") and METHOD_VALUE.fullmatch(value)
            if digits or re.search(r"\b(?:ribu|juta|rupiah)\b", line, re.I):
                amount = None
            if REVIEW_DATE.search(line) or DATE_HINT.search(line):
                dates.add(None)
            safe_above = ((kind == "header" and not digits and line.lower() != "terima kasih")
                          or (kind in ("shop", "merchant", "recipient") and value.removeprefix("- ") == shop))
    return amount if paid and success and payment else None, dates.pop() if len(dates) == 1 else None


def personal_transfer(rows):
    return (any(kind == "success" and GENERIC_SUCCESS.match(value) for kind, value in rows)
            and not any(kind in ("merchant", "shop") for kind, _ in rows)
            and any(kind == "recipient" and valid_name(value) and not SHOP.search(value)
                    and not REVIEW_SHOP.search(value) for kind, value in rows))


def review(original, parsed, blocked):
    """Keep a field of an unclear receipt only when nothing on the receipt speaks against it."""
    lines, rows = zip(*review_rows(original)) if original else ((), ())
    name, shop_clear = read_shop(rows, for_review=True)
    shop = name if name and shop_clear and is_shop_name(name, any(kind == "recipient" for kind, _ in rows)) else None
    amount, day = review_fields(lines, rows, shop)
    if blocked or amount is None:
        return None, shop, day
    # A purchase receipt can also show a recipient, transfer menu or advice.
    qris = has_qris_payment(rows) or any(REVIEW_QRIS.match(line) for line in lines)
    shop_purchase = shop and any(kind in ("merchant", "shop") for kind, _ in rows)
    # A name directly below its label can confirm a purchase without filling the shop field.
    if ("merchant", "") in rows and not any(kind == "recipient" for kind, _ in parsed):
        merchant, clear = read_shop(parsed)
        shop_purchase = (clear and merchant and is_shop_name(merchant, False) and not SEND_MONEY.match(merchant)
                         and any(row == ("merchant", "") and line == merchant for row, line in zip(rows, lines[1:])))
    if not qris and not shop_purchase and (personal_transfer(parsed) or any(SEND_MONEY.match(line) for line in lines)):
        return None, shop, day
    lines = [line for line in original if not ADVICE.fullmatch(line)]
    # The name of a known shop can hold a status word, like "Kafe Error".
    others = [line for line in lines if not (
        name and line.endswith(name) and classify(line)[1].removeprefix("- ") == name)]
    # Ignore a single "Merchant: Fail" placeholder, but keep a separate FAIL as payment evidence.
    if name and not shop and (collapse_ocr_spacing(name).strip(" .-()[]").lower() != "fail"
                              or len(lines) - len(others) != 1):
        others = lines
    if has_unpaid_status(others) or any(re.search(r"\btransfer\b", line, re.I) for line in others):
        amount = None
    return amount, shop, day


def split_status(first, second):
    word = first.removesuffix(":") + second
    if not BLOCKED.fullmatch(word):
        # Match REF/UNDED against refund and FAI/LING against failed.
        ending = re.search(r"(?:ed|s|ing)$", word, re.I)
        if not ending:
            return False
        stem = word[:ending.start()]
        if not (BLOCKED.fullmatch(stem) or BLOCKED.fullmatch(stem + "ed")):
            return False
    return not BLOCKED.fullmatch(first) and not BLOCKED.fullmatch(second)


def _read_receipt(lines, for_review):
    rows = list(pair_columns(lines))
    name, shop_clear = read_shop(rows)
    day, date_clear = read_date(rows)
    status = " ".join(line for line in lines if not ADVICE.fullmatch(line))
    # OCR can turn REF/UND into a reference. Require a whole word spanning both rows.
    fragments = (line.replace(" ", "") for line in lines)
    blocked = bool(BLOCKED.search(status)) or any(split_status(a, b) for a, b in set(pairwise(fragments)))
    amount, paid = (None, False) if blocked else read_payment(rows)
    clear = bool(paid and shop_clear and date_clear and has_purchase(rows, lines, name)
                 and all(known_detail(kind, value, amount) for kind, value in rows)
                 and not any(POINT_SOURCE.match(line) for line in lines))
    if for_review and not clear:
        amount, name, day = review(lines, rows, blocked)
    return Receipt(amount, name[:100].rstrip() if name else None, day, clear)
