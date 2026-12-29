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


# Reject unfinished payments, refunds, deposits and incoming transfers even after success.
SUCCESS = re.compile(
    r"(?:(?:status|pembayaran|transaksi|payment|transaction|transfer|qris)[ :=]+)*"
    r"(?:(?:anda|is) )?(?:berhasil|sukses|lunas|paid|approved|disetujui|successful|success|succeeded|completed)"
    r"(?: diproses| pembayaran| transaksi| payment| transaction| (?:by|with) card)?[!. ✅]*", re.I,
)
BLOCKED = re.compile(
    r"\b(?:refund(?:ed)?|pengembalian dana|reversal|reversed|void(?:ed)?|(?:dana|uang|transfer) masuk|"
    r"diterima dari|received from|(?P<deposit>top[ -]?up(?: saldo)?|isi (?:ulang )?saldo)|"
    r"gagal|dibatalkan|batal|menunggu|menanti|pending|failed|failure|unsuccessful|"
    r"ditunda|tertunda|ditangguhkan|dalam proses|awaiting|(?<!tanggal )k[ea]daluw?arsa|expired|"
    r"cancelled|canceled|ditolak|declined|denied|(?<!berhasil )diproses|processing|unpaid|belum|"
    r"tidak|not|time ?out|payment required|pay now|bayar sekarang|perlu (?:dibayar|pembayaran)|"
    r"deferred|masih berjalan|outstanding|in progress|on hold|dibekukan|rejected|dalam verifikasi|"
    r"masih terbuka|(?:silakan|harap|mohon) bayar|(?:lakukan|selesaikan|ulangi) pembayaran|bayar sebelum)\b", re.I,
)
# Ignore a conditional status in advice, leaving any later status visible.
CONDITION = re.compile(r"\b(?:jika|apabila|bila|kalau|if)\s(?:(?:pembayaran|transaksi|payment|"
                       r"transaction|transfer|anda|kamu|your|is|masih|tidak|not|belum)\s)*\w+", re.I)
SHOP = re.compile(r"(?:warung|kedai|toko|kopi|kantin|kios|bakmi|rumah makan|angkringan)\b", re.I)


def blocked(lines):
    status, seen_price = [], False
    for index, line in enumerate(lines):
        # A footer can advertise deposits. Keep titles, statuses, types and amounts.
        seen_price = seen_price or CURRENCY.search(line) or re.search(r"\d{3}", line)
        if seen_price and (kind := BLOCKED.search(line)) and kind["deposit"]:
            rest = (line[:kind.start()] + line[kind.end():]).strip(" :=-")
            title = not rest or TENDER.fullmatch(rest) or (line.startswith("jika ") and kind.end() == len(line))
            detail = re.search(r"\d|\b(?:status|jenis|tipe|type|transaksi|transaction)\b", rest, re.I)
            if not title and not detail and not any(SUCCESS.fullmatch(word) for word in rest.split()):
                line = rest
        # A shop name can contain a status word, as in "Warung Gagal Diet".
        nickname = SHOP.match(line) and re.fullmatch(r"\w+ (?:gagal \w+(?: \w+)?|pending)", line, re.I)
        after_success = index and SUCCESS.fullmatch(lines[index - 1])
        if (nickname or after_success and re.fullmatch(r"Batal [A-Z]\w+", line)) and not re.search(
            r"\b(?:otomatis|status|pesanan|transfer|bayar|pembayaran|transaksi|payment|transaction)\b", line, re.I
        ):
            line = re.sub(r"\b(?:gagal|batal|pending)\b", "", line, flags=re.I)
        status.append(line)
    return BLOCKED.search(" ".join(status))


# Keep labels separate from values so columns and ordinary lines use the same rules.
LABEL = re.compile(
    r"(?:(?P<reference>no\.? ref(?:erensi)?|nomor referensi|kode referensi|"
    r"ref(?:erence|erensi)?(?: number)?|transaction id|id transaksi|merchant (?:id|number|no))|"
    r"(?P<merchant>nama toko|toko(?=$| *[:=–—]| - )|(?:nama )?(?:merchant|penerima)|"
    r"beneficiary|(?:di)?bayar ke|kepada|ke|payee|paid to)|"
    r"(?P<transaction>(?:tanggal|tgl\.?|waktu) (?:transaksi|pembayaran)|(?:transaction|payment) (?:date|time))|"
    r"(?P<date>tanggal|tgl\.?|waktu|date|time)|(?P<tax>(?:total )?(?:pajak|ppn|pb1|tax))|"
    r"(?P<fee>(?:total )?(?:biaya(?: admin(?:istrasi)?| layanan| transfer| pengiriman| ongkir)?|"
    r"(?:service |delivery |admin |shipping )?(?:fee|charge)|admin|service|"
    r"diskon|discount|potongan(?: diskon)?|voucher|tip|ongkir|ongkos kirim|shipping|delivery))|"
    r"(?P<other>(?:sisa |your )?(?:saldo|balance|tagihan)(?: awal| akhir| kamu)?|"
    r"cashback|(?:jumlah )?poin|points?|koin)|(?P<unit>harga satuan|unit price)|"
    r"(?P<cash>(?:uang )?tunai|cash)|(?P<change>(?:uang )?kembali(?:an)?|change)|"
    r"(?P<paid>paid amount|amount paid|(?:total )?(?:dibayar|paid))|"
    r"(?P<final>grand total|total bayar|jumlah bayar)|"
    r"(?P<total>total(?: pembayaran| transaksi| belanja| tagihan| payment| amount| due)?|"
    r"tarif parkir|payment total|transaction total|bill total)|(?P<payment>bayar)|"
    r"(?P<count>jumlah(?: pembayaran)?)|(?P<nominal>nominal(?: pembayaran)?|amount)|"
    r"(?P<subtotal>sub ?total))(?=$|[ :=–—]|(?:rp|idr)\.?\s*\d)", re.I,
)
TENDER = re.compile(
    r"(?:(?:di)?bayar (?:dengan |via |pakai |menggunakan )?)?"
    r"(?:qris|kartu(?: debit| kredit)?|debit(?: bca)?|kredit|(?:debit|credit) card|"
    r"e[ -]?wallet|ovo|gopay|shopeepay|dana|linkaja)(?=\b|rp|idr)[ :=–—]*(.*)", re.I,
)
COUNT = re.compile(r"total[ :=]+(?:(?:items?|qty)[ :=]+\d+|\d+ (?:items?|qty))", re.I)
DETAIL = re.compile(
    r"(?:jl|jalan|jln|nama|gojek|grab\w*|gofood|shopee\w*|seabank|flip|no|nomor|id|nmid|mid|"
    r"kartu|card|item|harga|hemat|limit|batas|status|wib|wita|wit|bank|bca|m-bca|bri|bni|mandiri|"
    r"mobile|livin|brimo|pembayaran|transaksi|bukti|struk|payment|transaction|receipt|terima kasih|"
    r"transfer|detail|rincian|metode|selesai|bagikan|unduh|simpan|lanjutkan|sumber dana|"
    r"catatan|pesan|memo|keterangan|dari|notes?|message|from|kode|code|trip|info|bonus|paid (?:by|with))\b", re.I,
)
# Never carry personal details into the merchant name.
PERSON = re.compile(
    r"@|[*x]{3}[ -]?\d|\b(?:pelanggan|customer|payer|buyer|pemesan|pembeli|pembayar|"
    r"penumpang|driver|kurir|dikirim ke|alamat|address|tujuan|patokan|pendaftar|pengaju|penanggung|"
    r"pengantar|titik jemput|barang|passenger|courier|recipient|contact|rider|penerima paket|"
    r"atas nama|a\.? *n\b|akun|account|rek(?:ening)?\b|member|anggota|nasabah|kasir|cashier|pengirim|"
    r"sender|user|pengguna|pemilik|penyetor|pemegang|telp|telepon|ponsel|hp\b|phone|kontak|email|surel)", re.I,
)
# Dates under these headings belong to another event.
UNRELATED = re.compile(
    r"\b(?:berlaku|k[ea]daluw?arsa|jatuh tempo|promo(?:si|tion)?|due|valid|expir\w*|limit|batas|deadline|"
    r"estimasi|estimate|eta|pengiriman|pengantaran|kedatangan|pengambilan|jadwal|lahir|cetak|voucher|"
    r"berakhir|kode|reference|referensi|sampai|hingga|s/d)(?![a-z])|^pesan\b[^:]*:?$", re.I,
)
FEE = re.compile(r"\b(?:biaya|fees?|charge|diskon|discount|potongan|kupon|coupon|pajak|tax|ppn|ongkir|tip)\b", re.I)
CURRENCY = re.compile(r"(?:rp|idr)(?![a-z])", re.I)
# Start at the beginning of a number, never again after each dot.
ITEM = re.compile(r"\b\d+ *[x×]|\b[x×] *\d|(?:^| )\d[\d.,]{2,}$|(?<![\w.,])\d[\d.,]* *(?:kg|pcs|porsi|buah|lembar)\b", re.I)


def classify(line):
    if SUCCESS.fullmatch(line):
        return "success", line
    if parse_date(line):
        return "calendar", line
    if MONEY.fullmatch(line):
        return ("currency" if CURRENCY.match(line) else "number"), line
    if tender := TENDER.fullmatch(line):
        return ("tender", tender[1]) if not tender[1] or re.search(r"\d", tender[1]) else ("detail", line)
    if COUNT.fullmatch(line) or re.search(
        r"^(?:di)?bayar (?:oleh|dengan|via|pakai|menggunakan|tunai|cash)\b|"
        r"\b(?:berlaku|valid|jatuh tempo|estimasi|estimate|berakhir|hingga|sampai)\b", line, re.I
    ):
        return "detail", line
    if label := LABEL.match(line):
        return label.lastgroup, line[label.end():].lstrip(" :=–—")
    if DETAIL.match(line) or re.search(r"\b(?:saldo|cashback|balance)\b", line, re.I):
        return "detail", line
    if FEE.search(line):
        return "fee", line
    if ITEM.search(line) or CURRENCY.search(line):
        return "price", line
    if (PERSON.search(line) or sum(c.isdigit() for c in line) >= 8 or DATE.search(line)
            or UNRELATED.search(line) or re.search(r"[:=]|\b(?:jika|apabila|bila|kalau|if)\b", line, re.I)
            or not any(c.isalpha() or ord(c) >= 0x1F000 for c in line)):
        return "unknown", line
    return "name", line


def fits(field, kind, value):
    if field == "reference":
        return kind in ("name", "number", "unknown") and re.fullmatch(r"[\w-]+", value)
    if field in ("merchant", "transaction", "date"):
        return kind == ("name" if field == "merchant" else "calendar")
    if field in ("fee", "tax"):
        return MONEY.fullmatch(value.lstrip("-− "))
    return kind in ("currency", "number")


def fields(lines):
    rows = [classify(line) for line in lines]
    index = 0
    while index < len(rows):
        field, value = rows[index]
        index += 1
        if value:
            yield field, value
            continue
        following = rows[index][0] if index < len(rows) else None
        if field == "tender" and following not in ("number", "currency", "tender"):
            yield "detail", ""
            continue
        if (field == "reference" and following in ("name", "number", "currency", "unknown", "calendar")
                or field == "fee" and following == "calendar"):
            index += 1
            yield "detail", lines[index - 2]
            continue

        # A missing, extra or mismatched column makes the amount uncertain.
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
            yield field, value
        index = end


def unique(values):
    return next(iter(values)) if len(values) == 1 else None


# Keep each payment so equal halves of a split bill are counted twice.
def choose_amount(rows):
    amounts = {k: [] for k in ("total", "final", "nominal", "subtotal", "cash", "change", "tender")}
    cash, change, tenders = amounts["cash"], amounts["change"], amounts["tender"]
    plain = []
    proof = adjusted = fee = False
    previous = None
    has_items = any(k in ("unit", "price") for k, _ in rows)
    for field, value in rows:
        if field == "invalid":
            return None
        if field == "success":
            proof = True
        elif field in ("fee", "tax"):
            # Only tax after cash and change is informational.
            fee = True
            if not (field == "tax" and cash and change) and parse_amount(value.lstrip("-− "), True) != 0:
                if tenders:
                    return None
                adjusted = True
                amounts["total"].clear()
                amounts["final"].clear()
        elif field in ("currency", "number", "price"):
            if any(amounts.values()) or (plain and field == "price"):
                return None
            if field == "currency" and previous in (
                None, "success", "merchant", "calendar", "date", "transaction", "currency", "shop", "price",
            ):
                plain.append(parse_amount(value))
        elif field in amounts or field in ("paid", "count", "payment"):
            amount = parse_amount(value, allow_zero=field == "change")
            # Jumlah needs a currency mark. An item count or a zero fee proves nothing.
            if field in ("count", "nominal") and not CURRENCY.match(value):
                if field == "count" or has_items or not re.search(r"[.,]\d{3}", value):
                    amount = None
            if field in ("tender", "paid") and amount:
                proof = True
            key = {"paid": "final", "count": "nominal", "payment": "tender"}.get(field, field)
            amounts[key].append(amount)
            if key in ("total", "final", "tender"):
                adjusted = False
        previous = "shop" if field == "name" and SHOP.match(value) else field

    # Cash proves payment only when change agrees with the printed total.
    finals = amounts["final"]
    total = unique(set(finals or amounts["total"]))
    if cash and change:
        if len(cash) != 1 or len(change) != 1 or None in cash + change or cash[0] - change[0] != total:
            return None
        proof = True
    if not proof or adjusted or (tenders and (cash or change)):
        return None
    if len(tenders) > 1:
        if None in tenders or any(k == "payment" for k, _ in rows):
            return None
        return total if sum(tenders) == total else None
    # Prefer a final figure, then a payment, then a total, then a nominal amount.
    if tenders and (not finals or finals == [None]):
        return tenders[0]
    for field in ("final", "total", "nominal", "subtotal"):
        if amounts[field]:
            return None if field == "subtotal" and fee else unique(set(amounts[field]))
    return plain[0] if len(plain) == 1 else None


def read_receipt(text: str) -> Receipt:
    text = "\n".join(" ".join(line.split()) for line in text.splitlines())
    text = re.sub(r"[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff]", "", text)
    lines = [line.strip() for line in CONDITION.sub("jika", text).splitlines() if line.strip()]
    rows = list(fields(lines))
    merchants, after_success, first = set(), set(), None
    dates = {"transaction": set(), "date": set(), "calendar": set()}
    till = any(k in ("cash", "price") for k, _ in rows)
    previous = None
    for index, (field, value) in enumerate(rows):
        # Trust a labelled merchant, then the name after success, then the first line.
        if field == "merchant":
            value = value.removeprefix("- ")
            merchants.add(value if classify(value)[0] == "name" else None)
        elif field == "name":
            if previous == "success":
                after_success.add(value)
            elif index == 0:
                first = value
            elif previous == "name" and not till:
                first = None
        # Prefer an explicit transaction date and reject conflicting plain dates.
        if field in dates and (field != "calendar" or previous != "unrelated") and (day := parse_date(value)):
            dates[field].add(day)
        if field == "reference" or UNRELATED.search(value):
            previous = "unrelated"
        elif not re.match(r"^\d{1,2}:\d{2}", value):
            previous = field
    name = unique(merchants or after_success or {first})
    day = unique(dates["transaction"] or dates["date"] or dates["calendar"])
    amount = None if blocked(lines) else choose_amount(rows)
    return Receipt(amount, name[:100].rstrip() if name else None, day)
