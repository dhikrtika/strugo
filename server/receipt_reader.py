import re
from collections import defaultdict
from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal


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
    r"\b(?:konfirmasi|masukkan pin|geser untuk bayar|lanjutkan pembayaran|bayar sekarang|pay now|payment required|"
    r"dp|uang muka|down payment|cicilan|angsuran|install?ment|"
    r"\w*pay[ .-]?later|kredivo|akulaku|indodana|home ?credit|kasbon|tenor|s?pinjam\w*|loan|dana tunai|"
    r"atome|ada[ .-]?kami|julo|kredit[ .-]?pintar|easy[ .-]?cash|dana[ .-]?cita|"
    r"pembatalan|kembali dana|koreksi kredit|batas pembayaran|payment deadline|nota sementara|proforma|"
    r"isi ulang|(?:tambah|penambahan) saldo|(?:tarik|penarikan) (?:saldo|dana)|cash ?out|withdrawal|"
    r"terima (?:uang|dana|transfer|pembayaran)|(?:dana|transfer|pembayaran|uang|qris) diterima|saldo (?:masuk|bertambah)|"
    r"pemasukan|incoming|refund|pengembalian|dikembalikan|reversal|void|retur|top[ -]?up|isi saldo|"
    r"saldo berhasil ditambahkan|(?:tarik|penarikan) tunai|setor(?:an| tunai)|pencairan|gaji|"
    r"(?:dana|uang|transfer) masuk|diterima dari|menerima uang|"
    r"gagal|(?:di)?batal(?:kan)?|menunggu|menanti|pending|failed|unsuccessful|(?:di|ter)tunda|ditangguhkan|"
    r"dalam (?:proses|verifikasi)|(?<!tanggal )k[ea]daluw?arsa|expired|cancell?ed|ditolak|declined|denied|"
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
    rf"ovo (?:cash|points)|{STORED_VALUE}|bca|mandiri|bri|bni|seabank")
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
               r"(?:jumlah )?poin(?: anda)?|koin(?: shopee(?: didapat)?)?|(?:kamu )?hemat|(?:limit|batas) harian",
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


def parse_amount(value):
    match = MONEY.fullmatch(value)
    if not match or (match[4] and not CURRENCY.match(value)):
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


def valid_name(value):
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
        and not re.search(r"\b(?:total|transaksi|status|metode|pembayaran|transfer|jumlah|bank|cashback|promo)\b",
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
    rows = [classify(line) for line in lines]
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


def read_shop(rows):
    labels = {value.removeprefix("- ") for kind, value in rows if kind in ("merchant", "recipient")}
    shops = [value for kind, value in rows if kind == "shop"]
    if any(kind == "recipient" for kind, _ in rows) and any(
        RIDE.fullmatch(value) for kind, value in rows if kind in ("header", "shop")
    ):
        return None, False
    if labels:
        name = next(iter(labels))
        if len(labels) == 1 and valid_name(name):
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


def read_date(rows, is_heading=ambiguous_heading):
    dates = {"tx": set(), "date": set(), "other_date": set()}
    valid = True
    for index, (kind, value) in enumerate(rows):
        if kind not in dates:
            continue
        day = parse_date(value)
        if not day or day.year < 2000 or (kind == "date" and index and is_heading(*rows[index - 1])):
            valid = False
        else:
            dates[kind].add(day)
    possible = dates["tx"] | dates["date"]
    preferred = dates["tx"] or possible
    day = next(iter(preferred)) if len(preferred) == 1 else None
    return day, valid and len(possible) <= 1 and (day is not None or not dates["other_date"])


def known_detail(kind, value):
    if kind == "private":
        return bool(re.fullmatch(
            r"(?:nama )?(?:kasir|driver|pembayar|pemilik rekening|pengguna|mitra pengemudi|atas nama|diantar oleh)"
            r":? [a-z][a-z .'-]*", value, re.I))
    if kind in ("method", "source"):
        return bool(re.fullmatch(rf"(?:saldo )?(?:{METHODS}|tunai|cash|saldo|card)", value, re.I))
    if kind == "reference":
        return bool(re.fullmatch(r"[\w-]+", value) and not CURRENCY.search(value) and not DATE_HINT.search(value))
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
            amount = parse_amount(value)
            if amount is None or (not amount and kind not in ("remaining", "change")):
                return None
            if kind == "plain" and (not CURRENCY.match(value) or previous == "unknown"):
                return None
            if kind in ("tender", "qris") and not (CURRENCY.match(value) or GROUPED.search(value)):
                return None
            if kind == "count" and not CURRENCY.match(value):
                kind = "quantity"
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
    rf"(?:{TX_WORD}|(?:di)?bayar) sebagian|open bill)\b")
STATUS_ROW = rx(rf"\W*(?:(?:{TX_WORD}|pesanan|order|info) )?status\b|.*\bdana(?: [a-z]+)? ?kembali\b")
NO_NAME = rx(
    r"(?:(?:data|info(?:rmasi)?|merchant|toko) )?(?:(?:tidak|tak|belum|tanpa|no|not|sedang)\b.*|proses|"
    r"kosong|nihil|tiada|anonim|anonymous|unknown|none|null|nil|n[. ]?a|empty|blank|missing|tbd|"
    r"un(?:available|listed|named|specified))")
CLOCK = rx(r"(?:pukul )?\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?: wi(?:b|ta|t)| [ap]m)?")
DATE_HEADING = rx(
    r"\b(?:jatuh tempo|due|lahir|birth|dob|exp(?:ir\w*)?|k[ea]dalu\w*|berlaku|valid|berakhir|tanggal|tgl|"
    r"dicetak|print(?:ed| time)|reprint|cetak ulang|estimat\w+|estimasi|perkiraan|eta|pengiriman|pengantaran|pengambilan|"
    r"pick ?up|deliver by|periode (?:penagihan|tagihan)|billing period|"
    r"jadwal|schedule\w*|promo(?:si)?|voucher|kupon|diskon|deadline|batas (?:waktu|akhir|p\w+)|garansi|berikutnya)"
    r"(?:\b|(?=\d{1,2}[:.]\d{2}))|"
    r"(?:\b(?:date|sampai(?: dengan)?|hingga|until|sebelum|before|sejak|since|s[./]d)|"
    r"\b(?:cetak|(?:di)?ambil)(?: pada| pukul)?|^(?:print|delivery)(?: at| on)?)"
    rf"\W*(?:{CLOCK.pattern})?$|^(?:pesan(?: tanpa nilai)?|catatan|memo|keterangan)\W*$")
REVIEW_DATE = rx(rf"(?<!\d){DATE.pattern}(?!\d)")
# A plain number, but not the start of a price such as 20.000, 20rb or 20,-
PLAIN = r"\d{1,15}(?:-\d{1,15}){0,4}(?!\d|[.,]\d|,-| ?(?:rb|ribu|k|jt|juta|rupiah)(?:an)?\b)"
ADDRESS = rx(r"(?:jln?\.?|jalan) [a-z]+ \d{1,3}(?: ([a-z]+) \d{5})?")
HARMLESS_NUMBER = rx(
    # Phone and tax numbers
    r"(?<![\d.,])(?<!\d )(?:(?:\+?62[ (-]{0,2}|0)8[1-9]|\b(?:telp|telepon|phone)[: ]+\(?0[2-79])"
    r"(?:[ .•()-]{0,2}\d){7,11}?(?!\d)|"
    r"\bnpwp\b[ .:]*\d{2}\.?\d{3}\.?\d{3}\.?\d-?\d{3}\.?\d{3}\b|"
    # Sizes
    r"(?<![\d.,])(?:[1-9][.,]\d{3}|\d{1,4}) ?(?:ml|l|ltr|liter|cc|mg|gr?|gram|kg|mm|cm|km|m|gb|mb|kwh)\b|"
    # Opening hours
    r"(?<![\d.,])\d{1,2}[.:]\d{2} ?[-–] ?\d{1,2}[.:]\d{2}(?![\d.,])|"
    # Numbers of rooms, tables, queues, receipts and the like
    rf"^(?:catatan: )?(?:kamar|room|meja|table)\b[ .:#]*[a-z]?(?=\d{{1,3}}\b(?!-)){PLAIN}|"
    rf"(?:#|\b(?:no|nomor|antri?an|antrean|queue|struk|loket|kasir|lantai|blok|kode pos|terminal id|"
    rf"sejak|since|tahun)\b[ .:]*)#? ?[a-z]?{PLAIN}")
REVIEW_MONEY = rx(
    r"(?:rp\.?|idr|rupiah)(?![a-z])|"
    r"(?<!\d)\d{1,3}(?:[.,]\d{3})+(?!\d)|"
    r"(?<!\d)(?<!\d[/.])\d{3,}(?!\d|[/.]\d)|"
    r"(?<!\d)\d+(?:[.,]00|,-)(?!\d)|"
    r"\d ?(?:rb|ribu|k|jt|juta)(?:-?an)?\b|\b(?:ribu|juta)\b")
BARE_ID = rx(rf"(?:0\d+|\d{{7,}})(?: *{EMOJI}+)?")
PAYMENTS = AMOUNTS - {"count", "unit", "cash", "change", "remaining"}


def collapse_ocr_spacing(text: str) -> str:
    return OCR_SPACED.sub(lambda match: re.sub(r"[ .-]+", "", match.group(0)), text)


def read_receipt(text: str, *, for_review=False) -> Receipt:
    spaced, count = CONTROLS.subn(" ", text)
    receipt = _read_receipt(spaced, for_review)
    if not count:
        return receipt
    # Spaces keep digits apart, but can hide words like REFUND.
    joined = _read_receipt(CONTROLS.sub("", text), for_review)
    clear = (receipt.is_clear and joined.is_clear and receipt.amount == joined.amount
             and receipt.spent_on == joined.spent_on)
    if for_review and not clear:
        return Receipt(
            receipt.amount if receipt.amount == joined.amount else None,
            receipt.merchant if receipt.merchant == joined.merchant else None,
            receipt.spent_on if receipt.spent_on == joined.spent_on else None,
        )
    return replace(receipt, is_clear=clear)


def has_unpaid_status(lines):
    # A word with spaced letters can stand next to another one or continue on the next line.
    joined = collapse_ocr_spacing(" ".join(lines))
    lines = [collapse_ocr_spacing(line) for line in lines]
    if any(NOT_PAID.search(text) for text in {joined, " ".join(lines)}):
        return True
    for line, after in zip(lines, lines[1:] + [""]):
        plain = line.strip(" -*•>()[]")
        if STATUS_ROW.match(line) and not SUCCESS.fullmatch(plain) and not SUCCESS.fullmatch(f"{plain} {after}"):
            return True
    return False


def is_shop_name(name, has_recipient):
    plain = collapse_ocr_spacing(name).strip(" .-()[]")
    # "Toko tidak ditemukan" is not a shop, but "Tanpa Batas Coffee" is.
    if NO_NAME.fullmatch(plain) and not SHOP.search(re.sub(r"\btoko\b", "", name, flags=re.I)):
        return False
    return bool(SHOP.search(name)) or not (has_recipient or NOT_PAID.search(plain))


def other_date_heading(kind, value):
    if kind in ("merchant", "recipient", "shop"):
        return False
    # A lone Promo or Delivery label can be paired with the clock on the next line.
    if kind in ("discount", "fee"):
        return parse_amount(value.lstrip("+-− ")) is None and not re.fullmatch(r"\d{1,2}%", value)
    return (kind in ("date_heading", "cashback") or (kind == "reference" and CLOCK.fullmatch(value))
            or DATE_HEADING.search(value))


def remove_date(match):
    word = match[6]
    return match[0] if word and word.isalpha() and word.lower() not in MONTHS else " "


def review(lines, rows, name, shop_clear, blocked):
    """Keep a field of an unclear receipt only when nothing on the receipt speaks against it."""
    shop = name if name and shop_clear and is_shop_name(name, any(kind == "recipient" for kind, _ in rows)) else None
    day, date_clear = read_date(
        [(kind, value) for kind, value in rows if kind != "unknown" or not CLOCK.fullmatch(value)], other_date_heading)

    # Look for other dates and amounts in the rows we do not recognize.
    checked, other_money = [], False
    for kind, value in rows:
        if not known_detail(kind, value) or (kind in ("merchant", "recipient") and not shop_clear):
            undated = REVIEW_DATE.sub(remove_date, value)
            text = HARMLESS_NUMBER.sub(" ", undated)
            if undated != value or DATE_HINT.search(text):
                day = None
            # Only exempt a complete ID or street address, never the rest of a row.
            if kind == "reference" and re.fullmatch(r"[A-Z]{1,2} \d{1,15}", text):
                text = ""
            if address := ADDRESS.fullmatch(text):
                city = address[1]
                if not city or not (LABEL.match(city) or city.lower() in ("netto", "dibayarkan", "charge")):
                    text = ""
            other_money = other_money or REVIEW_MONEY.search(text)
            value = text
        checked.append((kind, value))

    amount, paid = read_payment(checked)
    # The name of a known shop can hold a status word, like "Kafe Error".
    others = [line for line in lines if not (
        name and line.endswith(name) and classify(line)[1].removeprefix("- ") == name)]
    # Ignore a single "Merchant: Fail" placeholder, but keep a separate FAIL as payment evidence.
    if name and not shop:
        plain = collapse_ocr_spacing(name).strip(" .-()[]")
        if plain.lower() != "fail" or len(lines) - len(others) != 1:
            others = lines
    if (blocked or not paid or other_money or has_unpaid_status(others)
            or any(kind in PAYMENTS and BARE_ID.fullmatch(value) for kind, value in rows)):
        amount = None
    return amount, shop, day if date_clear else None


def _read_receipt(cleaned: str, for_review: bool) -> Receipt:
    lines = [" ".join(line.split()) for line in cleaned.splitlines() if line.strip()]
    rows = list(pair_columns(lines))
    name, shop_clear = read_shop(rows)
    day, date_clear = read_date(rows)
    status_lines = [line for line in lines if not ADVICE.fullmatch(line)]
    blocked = bool(BLOCKED.search(" ".join(status_lines)))
    amount, paid = (None, False) if blocked else read_payment(rows)
    clear = bool(paid and shop_clear and date_clear and has_purchase(rows, lines, name)
                 and all(known_detail(kind, value) for kind, value in rows))
    if for_review and not clear:
        amount, name, day = review(status_lines, rows, name, shop_clear, blocked)
    return Receipt(amount, name[:100].rstrip() if name else None, day, clear)
