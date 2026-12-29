import re
from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class Receipt:
    amount: int | None
    merchant: str | None
    spent_on: date | None


# Match whole amounts so a malformed number cannot yield a valid prefix.
MONEY = re.compile(
    r"(?:rp\.?|idr)? *"
    r"(?:([0-9]{1,3}(?:\.[0-9]{3})+)(?:,00)?|"
    r"([0-9]{1,3}(?:,[0-9]{3})+)(?:\.00)?|([0-9]+)(?:[.,]00)?)"
    r"(?: *[\U0001F300-\U0001FAFF\ufe0f]+)?",
    re.I,
)


def parse_amount(value, allow_zero=False):
    match = MONEY.fullmatch(value)
    if not match:
        return None
    digits = match[match.lastindex].replace(".", "").replace(",", "").lstrip("0")
    if not digits and allow_zero:
        return 0
    if digits and len(digits) <= 10 and int(digits) <= 1_000_000_000:
        return int(digits)
    return None


MONTHS = {}
for number, names in enumerate((
    "januari january", "februari february", "maret march", "april", "mei may",
    "juni june", "juli july", "agustus august agt", "september sept",
    "oktober october", "november", "desember december",
), 1):
    for name in names.split():
        MONTHS[name] = MONTHS[name[:3]] = number

DATE = re.compile(
    r"(?:([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})|"
    r"([0-9]{1,2})([./-]| )([0-9]{1,2}|[a-z]{3,9})\5([0-9]{4}|[0-9]{2}))"
    r"(?:(?:,? |-)\d{1,2}:\d{2}(?::\d{2})?(?: (?:WIB|WITA|WIT))?)?",
    re.I,
)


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


# Only recognised labels can claim a payment. Other money fields are useful
# for matching columns, but never become candidates for the paid amount.
LABEL = re.compile(
    r"(?:(?P<reference>no\.? ref(?:erensi)?|nomor referensi|kode referensi|"
    r"ref(?:erence)?(?: number)?|transaction id|id transaksi|merchant (?:id|number|no))|"
    r"(?P<merchant>nama toko|toko(?=$| *[:=])|(?:nama )?(?:merchant|penerima)|"
    r"beneficiary|(?:di)?bayar ke|kepada|ke|payee|paid to)|"
    r"(?P<date>tanggal(?: transaksi| pembayaran)?|waktu(?: transaksi)?|"
    r"(?:transaction |payment )?(?:date|time))|"
    r"(?P<adjustment>(?:total )?(?:biaya(?: admin(?:istrasi)?| layanan| transfer| pengiriman| ongkir)?|"
    r"(?:service |delivery |admin |shipping )?(?:fee|charge)|admin|"
    r"diskon|discount|potongan(?: diskon)?|voucher|pajak|ppn|tax|tip|"
    r"ongkir|ongkos kirim|shipping|delivery))|"
    r"(?P<other>(?:sisa |your )?(?:saldo|balance)(?: awal| akhir| kamu)?|"
    r"(?:uang )?(?:tunai|kembali(?:an)?)|cash|change|cashback|(?:jumlah )?poin|points?)|"
    r"(?P<total>grand total|total(?: pembayaran| bayar| dibayar| transaksi| belanja|"
    r" tagihan| paid| payment| amount| due)?|jumlah bayar|bayar|dibayar|tarif parkir|"
    r"amount paid|paid(?: amount)?|payment total|transaction total|bill total)|"
    r"(?P<nominal>(?:nominal|jumlah)(?: pembayaran)?|amount)|"
    r"(?P<subtotal>sub ?total))(?=$|[ :=])", re.I,
)
FAILURE = re.compile(
    r"\b(?:gagal|dibatalkan|batal|menunggu|pending|failed|failure|unsuccessful|"
    r"ditunda|tertunda|dalam proses|awaiting payment|(?<!tanggal )k[ea]daluw?arsa|expired|"
    r"cancelled|canceled|ditolak|declined|diproses|processing|unpaid|"
    r"(?:belum|tidak) (?:dibayar|berhasil|sukses))\b", re.I,
)
CONDITION = re.compile(r"\b(?:jika|apabila|bila|kalau|if)\b", re.I)
STATUS = re.compile(
    r"(?:(?:status|pembayaran|transaksi|payment|transaction|transfer|qris)[ :=]+)*"
    r"(?:(?:anda|is) )?(?:(?P<success>berhasil|sukses|successful|success|succeeded|completed)|"
    rf"(?:sedang )?{FAILURE.pattern}(?: konfirmasi| karena .+| oleh (?:pengguna|sistem))?)"
    r"(?: diproses| pembayaran| transaksi| payment| transaction)?[!. ✅❌]*", re.I,
)
ITEM_COUNT = re.compile(
    r"total[ :=]+(?:(?:items?|qty)[ :=]+[0-9]+|[0-9]+ (?:items?|qty))", re.I,
)
METHOD = re.compile(
    r"(?:(?:di)?bayar (?:dengan|via|pakai|menggunakan|qris|tunai|cash|kartu)|"
    r"metode pembayaran|payment method|"
    r"paid (?:by|with)|sumber dana)\b", re.I,
)
ADJUSTMENT = re.compile(
    r"\b(?:biaya|admin|fees?|charge|diskon|discount|potongan|voucher|pajak|tax|"
    r"ppn|ongkir|pengiriman|kirim|shipping|delivery|tip)\b", re.I,
)
PRIVATE = re.compile(
    r"(?:catatan|pesan|memo|keterangan|dari|(?:nama )?pengirim|alamat|"
    r"notes?|message|from|sender|address|"
    r"(?:tanggal |masa )?(?:berlaku|k[ea]daluw?arsa|jatuh tempo|promo)|"
    r"due|valid|expir\w*|kode(?! referensi\b)|code)\b", re.I,
)
METADATA = re.compile(
    r"(?:jl|jalan|jln|telp|telepon|hp|phone|kontak|jika|if|"
    r"no|nomor|id|nmid|mid|kartu|card|"
    r"kasir|cashier|item|harga|hemat|limit|batas|status|wib|wita|wit|"
    r"bank|bca|m-bca|bri|bni|mandiri|mobile|livin|brimo|gopay|ovo|dana|shopeepay|"
    r"qris|pembayaran|transaksi|bukti|struk|payment|transaction|receipt|terima kasih|"
    r"transfer|detail|rincian|metode|selesai|bagikan|unduh|simpan|lanjutkan)\b", re.I,
)
CURRENCY = re.compile(r"(?:[-−] *)?(?:rp|idr)(?![a-z])", re.I)
ITEM = re.compile(
    r"\b\d+ *[x×]|\b[x×] *\d|(?:^| )\d[\d.,]{2,}$|"
    r"\b\d[\d.,]* *(?:kg|pcs|porsi|buah|lembar)\b", re.I,
)
SHOP = re.compile(r"(?:warung|kedai|toko|kopi|kantin|kios|bakmi|rumah makan)\b", re.I)


def merchant_name(value):
    if ":" in value or "=" in value or PRIVATE.match(value):
        return None
    if METADATA.match(value) or METHOD.match(value):
        return None
    if STATUS.fullmatch(value) or LABEL.fullmatch(value) or DATE.search(value):
        return None
    if CURRENCY.search(value) or ITEM.search(value) or re.fullmatch(r"(?:rp)+", value, re.I):
        return None
    if any(c.isalpha() or ord(c) >= 0x1F000 for c in value):
        return value[:100].rstrip()
    return None


def classify(line):
    if CONDITION.search(line) and FAILURE.search(line):
        return "metadata", line
    if status := STATUS.fullmatch(line):
        return ("success" if status["success"] else "failed"), line
    if ITEM_COUNT.fullmatch(line):
        return "metadata", line
    if METHOD.match(line):
        return "method", line
    if PRIVATE.match(line):
        return "private", line
    if label := LABEL.match(line):
        return label.lastgroup, line[label.end():].lstrip(" :=")
    if line.endswith((":", "=")):
        return "private", line
    if ADJUSTMENT.search(line):
        return "adjustment", line
    if METADATA.match(line):
        return "metadata", line
    return "plain", line


def fits(field, value):
    if field == "merchant":
        return merchant_name(value) is not None
    if field == "reference":
        return re.fullmatch(r"[\w-]+", value) and not (CURRENCY.match(value) or DATE.fullmatch(value))
    if field == "date":
        return parse_date(value) is not None
    if field == "adjustment":
        value = value.lstrip("-− ")
    return MONEY.fullmatch(value)


def plain_kind(value):
    if parse_date(value):
        return "date"
    if CURRENCY.match(value) and MONEY.fullmatch(value):
        return "currency"
    if ITEM.search(value):
        return "priced_item" if CURRENCY.search(value) else "item"
    if merchant_name(value):
        return "shop" if SHOP.match(value) else "name"
    return "unknown"


def fields(lines):
    # A run of N headings must have exactly N values, in the same order.
    rows = [classify(line) for line in lines]
    index = 0
    while index < len(rows):
        field, value = rows[index]
        if value:
            if field == "plain":
                if index and rows[index - 1][0] == "private":
                    field = "metadata"
                else:
                    field = plain_kind(value)
            yield field, value
            index += 1
            continue

        start = index
        while index < len(rows) and not rows[index][1]:
            index += 1
        labels = rows[start:index]
        end = index + len(labels)
        values = rows[index:end]
        if len(labels) == 1 and field == "reference":
            # A reference printed separately never supplies a payment or date.
            if values and values[0][0] == "plain":
                index += 1
            yield "reference", ""
            continue
        for (field, _), (kind, value) in zip(labels, values):
            if kind != "plain" or not fits(field, value):
                yield "invalid", ""
                return
            yield field, value
        if len(values) != len(labels):
            yield "invalid", ""
            return
        if end < len(rows) and rows[end][0] == "plain":
            if len(labels) > 1 or MONEY.fullmatch(rows[end][1]):
                yield "invalid", ""
                return
        index = end


def unique(values):
    return next(iter(values)) if len(values) == 1 else None


def choose_amount(rows, lines):
    amounts = {"total": set(), "nominal": set(), "subtotal": set()}
    adjustments = []
    plain = []
    success = False
    previous = None
    for field, value in rows:
        if field in ("failed", "invalid"):
            return None
        if field in amounts:
            amounts[field].add(parse_amount(value))
        elif field == "adjustment":
            adjustments.append(parse_amount(value.lstrip("-− "), allow_zero=True))
        elif field == "success":
            success = True
        elif field == "currency":
            if previous in (None, "success", "merchant", "date", "currency", "shop", "priced_item"):
                plain.append(parse_amount(value))
        previous = field

    # A failure word can also be part of a shop name on a successful receipt.
    if not success and any(FAILURE.search(line) and not CONDITION.search(line) for line in lines):
        return None
    if amounts["total"]:
        return unique(amounts["total"])
    if amounts["nominal"]:
        if all(fee == 0 for fee in adjustments):
            return unique(amounts["nominal"])
        return None
    if amounts["subtotal"]:
        return None if adjustments else unique(amounts["subtotal"])
    if success and len(plain) == 1:
        return plain[0]
    return None


def read_receipt(text: str) -> Receipt:
    lines = []
    for raw in text.splitlines():
        line = " ".join(raw.split())
        line = re.sub(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]", "", line).strip()
        if line:
            lines.append(line)

    rows = list(fields(lines))
    merchants, after_success, names, dates = set(), set(), set(), set()
    previous = None
    for field, value in rows:
        if field == "merchant":
            merchants.add(merchant_name(value))
        elif field == "date":
            if day := parse_date(value):
                dates.add(day)
        elif field in ("name", "shop"):
            if previous == "success":
                after_success.add(merchant_name(value))
            elif previous is None or field == "shop" or names:
                names.add(merchant_name(value))
        previous = field

    # A till receipt starts with the shop and often lists unpriced item names.
    till = any(k in ("subtotal", "adjustment", "other", "item", "priced_item") for k, _ in rows)
    if till and rows[0][0] in ("shop", "name"):
        names = {merchant_name(rows[0][1])}
    merchant = unique(merchants or after_success or names)
    return Receipt(choose_amount(rows, lines), merchant, unique(dates))
