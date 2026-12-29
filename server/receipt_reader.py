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
    r"(?:(?:,? | • |-)\d{1,2}:\d{2}(?::\d{2})?(?: (?:WIB|WITA|WIT|[AP]M|\d+\.\d+\.\d+))?)?",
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
    r"(?P<merchant>nama toko|toko(?=$| *[:=–—]| - )|(?:nama )?(?:merchant|penerima)|"
    r"beneficiary|(?:di)?bayar ke|kepada|ke|payee|paid to)|"
    r"(?P<date>(?:tanggal|tgl\.?|waktu)(?: transaksi| pembayaran)?|"
    r"(?:transaction |payment )?(?:date|time))|"
    r"(?P<adjustment>(?:total )?(?:biaya(?: admin(?:istrasi)?| layanan| transfer| pengiriman| ongkir)?|"
    r"(?:service |delivery |admin |shipping )?(?:fee|charge)|admin|"
    r"diskon|discount|potongan(?: diskon)?|voucher|pajak|ppn|tax|tip|"
    r"ongkir|ongkos kirim|shipping|delivery))|"
    r"(?P<other>(?:sisa |your )?(?:saldo|balance)(?: awal| akhir| kamu)?|"
    r"cashback|(?:jumlah )?poin|points?)|(?P<cash>(?:uang )?(?:tunai|kembali(?:an)?)|cash|change)|"
    r"(?P<total>grand total|total(?: pembayaran| bayar| dibayar| transaksi| belanja|"
    r" tagihan| paid| payment| amount| due)?|jumlah bayar|dibayar|tarif parkir|"
    r"payment total|transaction total|bill total)|(?P<tender>bayar)|"
    r"(?P<paid>amount paid|paid(?: amount)?)|(?P<nominal>(?:nominal|jumlah)(?: pembayaran)?|amount)|"
    r"(?P<subtotal>sub ?total))(?=$|[ :=–—])", re.I,
)
SUCCESS = re.compile(
    r"(?:(?:status|pembayaran|transaksi|payment|transaction|transfer|qris)[ :=]+)*"
    r"(?:(?:anda|is) )?(?:berhasil|sukses|successful|success|succeeded|completed)"
    r"(?: diproses| pembayaran| transaksi| payment| transaction)?[!. ✅]*", re.I,
)
FAILURE = re.compile(
    r"\b(?:gagal|dibatalkan|batal|menunggu|pending|failed|failure|unsuccessful|"
    r"ditunda|tertunda|dalam proses|awaiting payment|(?<!tanggal )k[ea]daluw?arsa|expired|"
    r"cancelled|canceled|ditolak|declined|diproses|processing|unpaid|"
    r"not (?:yet )?(?:paid|completed|successful|settled)|"
    r"belum|tidak (?:\w+ ){0,2}(?:(?:di)?bayar(?:kan)?|lunas|berhasil|sukses|selesai))\b", re.I,
)
CONDITION = re.compile(r"\b(?:jika|apabila|bila|kalau|if)\b", re.I)
TENDER = re.compile(
    r"(?:(?:di)?bayar (?:dengan |via |pakai |menggunakan )?)?"
    r"(?:qris|(?:kartu )?(?:debit|kredit)|(?:debit|credit) card)\b[ :=–—]*(.*)", re.I,
)
ITEM_COUNT = re.compile(
    r"total[ :=]+(?:(?:items?|qty)[ :=]+[0-9]+|[0-9]+ (?:items?|qty))", re.I,
)
METHOD = re.compile(
    r"(?:(?:di)?bayar (?:dengan|via|pakai|menggunakan|qris|tunai|cash|kartu)|"
    r"metode pembayaran|payment method|paid (?:by|with)|sumber dana)\b", re.I,
)
ADJUSTMENT = re.compile(
    r"\b(?:biaya|admin|fees?|charge|diskon|discount|potongan|voucher|kupon|coupon|pajak|tax|"
    r"ppn|ongkir|pengiriman|kirim|shipping|delivery|tip)\b", re.I,
)
# A name may contain a dash, but must never contain personal details.
PERSON = re.compile(
    r"@|(?:\d[ ().+-]*){8}|[*x]{3}[ -]?\d|\b(?:pelanggan|customer|payer|pemesan|pembeli|"
    r"atas nama|a\.? *n|akun|account|rek(?:ening)?|member|anggota|nasabah|"
    r"kasir|cashier|pengirim|sender|user|pengguna|pemilik|penyetor|pemegang|"
    r"telp|telepon|ponsel|hp|phone|kontak|email|surel)\b", re.I,
)
PRIVATE = re.compile(
    r"(?:catatan|pesan|memo|keterangan|dari|alamat|notes?|message|from|address|"
    r"(?:tanggal |masa )?(?:berlaku|k[ea]daluw?arsa|jatuh tempo|promo)|"
    r"due|valid|expir\w*|kode(?! referensi\b)|code)\b", re.I,
)
METADATA = re.compile(
    r"(?:jl|jalan|jln|jika|if|nama|gojek|grab\w*|gofood|shopee(?:food|pay)?|linkaja|seabank|flip|"
    r"no|nomor|id|nmid|mid|kartu|card|item|harga|hemat|limit|batas|status|wib|wita|wit|"
    r"bank|bca|m-bca|bri|bni|mandiri|mobile|livin|brimo|gopay|ovo|dana|"
    r"qris|pembayaran|transaksi|bukti|struk|payment|transaction|receipt|terima kasih|"
    r"transfer|detail|rincian|metode|selesai|bagikan|unduh|simpan|lanjutkan)\b", re.I,
)
CURRENCY = re.compile(r"(?:[-−] *)?(?:rp|idr)(?![a-z])", re.I)
ITEM = re.compile(
    r"\b\d+ *[x×]|\b[x×] *\d|(?:^| )\d[\d.,]{2,}$|"
    r"\b\d[\d.,]* *(?:kg|pcs|porsi|buah|lembar)\b", re.I,
)
SHOP = re.compile(r"(?:warung|kedai|toko|kopi|kantin|kios|bakmi|rumah makan|angkringan|alfamart|indomaret)\b", re.I)


def plain_kind(value):
    if parse_date(value):
        return "calendar"
    if MONEY.fullmatch(value):
        return "currency" if CURRENCY.match(value) else "number"
    if ITEM.search(value):
        return "priced_item" if CURRENCY.search(value) else "item"
    if PERSON.search(value) or re.search(r"[:=]", value) or PRIVATE.match(value):
        return "unknown"
    if METADATA.match(value) or METHOD.match(value) or LABEL.match(value) or SUCCESS.fullmatch(value):
        return "metadata"
    if DATE.search(value) or CURRENCY.search(value):
        return "unknown"
    if SHOP.match(value):
        return "shop"
    if not re.search(r" [–—-]|[–—-] ", value) and any(c.isalpha() or ord(c) >= 0x1F000 for c in value):
        return "name"
    return "unknown"


def classify(line, success):
    if SUCCESS.fullmatch(line):
        return "success", line
    # Help text protects only the part of the clause after "jika" or "if".
    if FAILURE.search(line):
        clauses = re.split(r"[.,;:!?|–—]", line)
        if not any(FAILURE.search(CONDITION.split(part, 1)[0]) for part in clauses):
            return "metadata", line
        # A successful payment can name a shop like "Warung Gagal Diet".
        nickname = SHOP.match(line) or re.fullmatch(r"batal \w+", line, re.I)
        status = re.search(r"\b(?:belum|bayar|pembayaran|transaksi|payment|transaction)\b", line, re.I)
        if not success or not nickname or status or len(clauses) > 1:
            return "failed", line
    if tender := TENDER.fullmatch(line):
        if not tender[1] or re.search(r"\d", tender[1]):
            return "tender", tender[1]
    if ITEM_COUNT.fullmatch(line) or METHOD.match(line):
        return "method", line
    # A note with its own value leaves the next date free.
    if PRIVATE.match(line):
        return ("detail" if re.search(r"[:=–—-] *\S", line) else "metadata"), line
    if label := LABEL.match(line):
        value = line[label.end():].lstrip(" :=–—")
        if label.lastgroup == "merchant" and value:
            value = value.removeprefix("- ")
            if plain_kind(value) not in ("name", "shop"):
                return "bad_merchant", line
        return label.lastgroup, value
    if ADJUSTMENT.search(line):
        return "adjustment", line
    if re.match(r"(?:jl|jalan|jln)\b.+\d", line, re.I):
        return "detail", line
    return plain_kind(line), line


def fits(field, kind, value):
    if field == "merchant":
        return kind in ("name", "shop")
    if field == "reference":
        return kind in ("name", "number", "unknown") and re.fullmatch(r"[\w-]+", value)
    if field == "date":
        return kind == "calendar"
    if field == "adjustment":
        return MONEY.fullmatch(value.lstrip("-− "))
    return kind in ("currency", "number")


def fields(lines):
    success = any(SUCCESS.fullmatch(line) for line in lines)
    rows = [classify(line, success) for line in lines]
    index = 0
    while index < len(rows):
        field, value = rows[index]
        index += 1
        if value:
            yield field, value
            continue

        # A method alone can be a heading. A reference owns the next value.
        following = rows[index][0] if index < len(rows) else None
        if field == "tender" and following not in ("number", "currency"):
            yield "method", ""
            continue
        if field == "reference" and following in ("name", "shop", "number", "currency", "unknown"):
            index += 1
            yield "reference", ""
            continue
        if field in ("reference", "adjustment", "other") and following == "calendar":
            index += 1
            continue

        # Match each column by type. A date can follow the values, extra money cannot.
        start = index - 1
        while index < len(rows) and not rows[index][1]:
            index += 1
        labels = rows[start:index]
        end = index + len(labels)
        if end > len(rows) or (end < len(rows) and rows[end][0] in ("number", "currency")):
            yield "invalid", ""
            return
        for (field, _), (kind, value) in zip(labels, rows[index:end]):
            if not fits(field, kind, value):
                yield "invalid", ""
                return
            # Fees in a merchant summary are printed alongside the total.
            if field == "adjustment" and labels[0][0] == "merchant" and kind == "currency":
                field = "breakdown"
            yield field, value
        index = end


def unique(values):
    return next(iter(values)) if len(values) == 1 else None


def choose_amount(rows):
    amounts = {"total": set(), "paid": set(), "tender": set(), "nominal": set(), "subtotal": set()}
    fees, plain = [], []
    currency_fee = any(k == "adjustment" and CURRENCY.match(v) for k, v in rows)
    previous = None
    success = False
    for field, value in rows:
        if field in ("failed", "invalid"):
            return None
        if field == "success":
            success = True
        elif field in amounts:
            amount = parse_amount(value)
            # A zero fee can supply currency for thousands. Small counts still need a mark.
            if field == "nominal" and not (CURRENCY.match(value) or re.search(r"[.,]\d{3}", value)):
                amount = amount if currency_fee and amount and amount >= 1000 else None
            amounts[field].add(amount)
        elif field in ("adjustment", "breakdown"):
            fee = parse_amount(value.lstrip("-− "), allow_zero=True)
            fees.append(fee)
            # A later charge or discount makes earlier prices provisional.
            if field == "adjustment" and fee != 0:
                if amounts["total"]:
                    amounts["total"].add(None)
                if success and plain:
                    plain.append(None)
        elif field in ("currency", "number", "item", "priced_item", "unknown") and any(amounts.values()):
            # An unexplained price could be another payment.
            if CURRENCY.search(value) or re.search(r"\b\d[\d.,]{2,}$", value):
                for values in amounts.values():
                    if values:
                        values.add(None)
        elif field == "currency" and previous in (
            None, "success", "merchant", "date", "calendar", "currency", "shop", "priced_item",
        ):
            plain.append(parse_amount(value))
        previous = field

    # Prefer a final payment, unless cash or change suggests a split bill.
    if amounts["tender"] and any(field == "cash" for field, _ in rows):
        return None
    final = amounts["tender"] or amounts["total"]
    if final or amounts["paid"]:
        return unique(final | amounts["paid"])
    if amounts["nominal"]:
        return unique(amounts["nominal"]) if all(fee == 0 for fee in fees) else None
    if amounts["subtotal"]:
        return None if fees else unique(amounts["subtotal"])
    return plain[0] if success and len(plain) == 1 else None


def read_receipt(text: str) -> Receipt:
    lines = []
    for raw in text.splitlines():
        line = " ".join(raw.split())
        line = re.sub(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]", "", line).strip()
        if line:
            lines.append(line)

    rows = list(fields(lines))
    merchants, after_success, dates = set(), set(), set()
    till = any(k in ("subtotal", "adjustment", "cash", "other", "item", "priced_item") for k, _ in rows)
    # Prefer a merchant label, then a name after success, then a shop header.
    previous = first = None
    for index, (field, value) in enumerate(rows):
        if field in ("merchant", "bad_merchant"):
            merchants.add(value if field == "merchant" else None)
        elif field in ("name", "shop"):
            if previous == "success":
                after_success.add(value)
            elif index == 0 or (field == "shop" and previous == "other" and index >= 2
                                and rows[index - 2][0] == "method"):
                first = value
            elif not till:
                first = None
        # A bare date needs a clear boundary, never an unknown heading.
        elif field == "date" or (field == "calendar" and previous in (
            None, "success", "merchant", "shop", "currency", "total", "nominal",
            "paid", "tender", "detail", "calendar", "other", "cash", "breakdown",
        )):
            if day := parse_date(value):
                dates.add(day)
        previous = field
    name = unique(merchants or after_success or {first})
    return Receipt(choose_amount(rows), name[:100].rstrip() if name else None, unique(dates))
