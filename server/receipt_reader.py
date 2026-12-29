import re
from collections import deque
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
    r"([0-9]{1,3}(?:,[0-9]{3})+)(?:\.00)?|([0-9]+)(?:[.,]00)?)",
    re.I,
)


def parse_amount(value):
    match = MONEY.fullmatch(value)
    if not match:
        return None
    digits = match[match.lastindex].replace(".", "").replace(",", "").lstrip("0")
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
    r"(?<![\w./-])(?:([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})|"
    r"([0-9]{1,2})([./-]| )([0-9]{1,2}|[a-z]{3,9})\5([0-9]{4}|[0-9]{2}))(?![\w./-])",
    re.I,
)


def parse_date(match):
    year, month, day, first, _, middle, last = match.groups()
    if first:
        day = first
        month = middle if middle.isdecimal() else MONTHS.get(middle.lower(), 0)
        year = "20" + last if len(last) == 2 else last
    try:
        return date(int(year), int(month), int(day))
    except ValueError:
        return None


EXCLUDED = re.compile(
    r"\b(?:biaya|admin|fee|saldo|balance|diskon|discount|potongan|voucher|ongkir|"
    r"hemat|limit|promo|cashback|poin|points?|pajak|tax|ppn|tip|tunai|cash|kembali(?:an)?|change|"
    r"harga|item|no|nomor|ref(?:erence)?|referensi|id|transaction id|telepon|telp|"
    r"phone|hp|card|kartu|nmid|mid|merchant (?:id|number|no)|kasir|cashier)\b",
    re.I,
)
LABEL = re.compile(
    rf"(?:(?P<ignore>(?:(?:total|jumlah|nominal) )?{EXCLUDED.pattern}\.?)|"
    r"(?P<total>grand total|total(?: pembayaran| bayar| paid| payment| amount)?)|"
    r"(?P<nominal>nominal(?: pembayaran)?|jumlah(?: pembayaran)?|amount)|"
    r"(?P<subtotal>sub ?total)|"
    r"(?P<merchant>nama toko|toko(?=$| *[:=])|(?:nama )?(?:merchant|penerima)|"
    r"dibayar ke|kepada|payee|paid to)|"
    r"(?P<date>tanggal(?: transaksi)?|waktu|date|time))(?=$|[ :=])",
    re.I,
)
STATUS = re.compile(
    r"\b(?:bank|bca|bri|bni|mandiri|mobile|livin|brimo|gopay|ovo|dana|shopeepay|"
    r"qris|pembayaran|transaksi|berhasil|sukses|gagal|bukti|struk|payment|"
    r"successful|success|receipt|terima kasih|transfer|wib|wita|wit)\b", re.I,
)
ACTION = re.compile(
    r"(?:bayar|dibayar|detail|rincian|metode|sumber dana|sisa saldo|selesai|"
    r"bagikan|unduh|simpan|lanjutkan) *:?", re.I,
)
CURRENCY = re.compile(r"(?:[-−] *)?(?:rp|idr)(?![a-z])", re.I)


def merchant_name(value):
    if STATUS.search(value) or DATE.search(value) or CURRENCY.search(value):
        return None
    if ACTION.fullmatch(value) or LABEL.fullmatch(value) or re.fullmatch(r"(?:rp)+", value, re.I):
        return None
    if any(c.isalpha() or ord(c) >= 0x1F000 for c in value):
        return value[:100].rstrip()
    return None


def unique(values):
    return next(iter(values)) if len(values) == 1 else None


def read_receipt(text: str) -> Receipt:
    amounts = {"total": set(), "nominal": set(), "subtotal": set(), "plain": set()}
    merchants, names, dates = set(), set(), set()
    pending = deque()
    reading_values = False
    excluded = False
    for raw in text.splitlines():
        line = " ".join(raw.split())
        line = re.sub(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]", "", line).strip()
        if not line:
            continue

        previous_excluded = excluded
        excluded = bool(EXCLUDED.search(line) or
                        re.search(r"\b(tanggal|waktu|date|time)\b", line, re.I))

        # OCR sometimes lists a column of labels before the column of values.
        label = LABEL.match(line)
        if label:
            field = label.lastgroup
            value = line[label.end():].lstrip(" :=")
            # A payment method like "Saldo Uji" may precede the shop name.
            if not pending and line.lower().startswith("saldo ") and value:
                continue
            if not value or (field == "ignore" and not re.search(r"\d", value)):
                pending.append(field)
                continue
            if pending and (reading_values or "total" in pending):
                amounts["total"].add(None)
            pending.clear()
            reading_values = False
        elif pending:
            field = pending.popleft()
            reading_values = bool(pending)
            value = line.lstrip(": ")
        else:
            field = "plain"
            value = line

        if field == "ignore":
            continue
        if field in ("total", "nominal", "subtotal"):
            amounts[field].add(parse_amount(value))
        elif field == "plain" and CURRENCY.match(value):
            if not (previous_excluded or excluded):
                amounts[field].add(parse_amount(value))
        elif field == "merchant":
            merchants.add(merchant_name(value))
        elif match := DATE.search(value):
            dates.add(parse_date(match))
        elif field == "plain" and not STATUS.search(value):
            if re.search(r"\b\d{1,5} *[x×]|\b[x×] *\d", value, re.I):
                if not CURRENCY.search(value):
                    pending.append("ignore")
            elif name := merchant_name(value):
                names.add(name)

    if reading_values or "total" in pending:
        amounts["total"].add(None)

    # Conflicting or invalid totals must not fall back to a smaller amount.
    amount = next((unique(values) for values in amounts.values() if values), None)
    return Receipt(amount, unique(merchants or names), unique(dates))
