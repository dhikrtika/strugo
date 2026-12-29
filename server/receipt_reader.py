import re
from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class Receipt:
    amount: int | None
    merchant: str | None
    spent_on: date | None
    is_clear: bool = False


def rx(pattern):
    return re.compile(pattern, re.I)


EMOJI = r"[\U0001F300-\U0001FAFF\ufe0f✅]"
JIKA = r"\b(?:jika|apabila|bila|kalau|if)\b"
TX_WORD = r"pembayaran|transaksi|payment|transaction"
MONEY = rx(
    rf"(?:rp\.?|idr)? *(?:([0-9]{{1,3}}(?:\.[0-9]{{3}})+)(?:,00)?|"
    rf"([0-9]{{1,3}}(?:,[0-9]{{3}})+)(?:\.00)?|([0-9]+)(?:[.,]00)?)(?: *{EMOJI}+)?")
CURRENCY = rx(r"(?:rp\.?|idr)(?![a-z])")
GROUPED = re.compile(r"[.,][0-9]{3}(?!\d)")
BAD_NUM = re.compile(r"(?:^| )\d[\d.,]{2,}$")
MONTHS = {
    w[:n]: i for i, g in enumerate(
        "januari january/februari february/maret march/april/mei may/juni june/"
        "juli july/agustus august agt/september sept/oktober october/november/desember december".split("/"), 1
    ) for w in g.split() for n in (len(w), 3)}
DATE = rx(
    r"(?:(?:senin|selasa|rabu|kamis|jum'?at|sabtu|minggu|mon|tue|wed|thu|fri|sat|sun)[a-z]*,? )?"
    r"(?:([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})|([0-9]{1,2})([./-]| )([0-9]{1,2}|[a-z]{3,9})\5([0-9]{4}|[0-9]{2}))"
    r"(?:(?:,? | • |-)\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?: (?:WIB|WITA|WIT|[AP]M|\d+\.\d+\.\d+))?)?")
DATE_HINT = rx(
    r"\b(?:19|20)\d{2}\b|\b\d{1,2}[./•-]\d{1,2}[./•-]\d{2,4}\b|"
    r"\b\d{1,2} (?:" + "|".join(k for k in MONTHS if len(k) == 3) + r")[a-z]*\b")
SUCCESS = rx(
    rf"(?:{EMOJI}| )*(?:(?:struk|bukti|status|{TX_WORD}|transfer|qris|qr|pesanan)[ :=]+){{0,4}}(?:(?:anda|is) )?"
    rf"(?:berhasil|sukses|lunas|paid|approved|disetujui|success(?:ful)?|completed|selesai)"
    rf"(?: (?:diproses|{TX_WORD}|with card))?[!. {EMOJI[1:]}*")
# Words that mean the receipt is not a completed expense.
BLOCKED = rx(
    r"\b(?:konfirmasi|masukkan pin|geser untuk bayar|lanjutkan pembayaran|bayar sekarang|pay now|payment required|"
    r"refund|pengembalian|dikembalikan|reversal|void|retur|top[ -]?up|isi (?:ulang )?saldo|"
    r"saldo berhasil ditambahkan|(?:tarik|penarikan) tunai|setor(?:an| tunai)|pinjaman|pencairan|gaji|"
    r"(?:dana|uang|transfer) masuk|diterima dari|(?:uang|qris|pembayaran qris) diterima|menerima uang|"
    r"gagal|(?:di)?batal(?:kan)?|menunggu|menanti|pending|failed|unsuccessful|(?:di|ter)tunda|ditangguhkan|"
    r"dalam (?:proses|verifikasi)|(?<!tanggal )k[ea]daluw?arsa|expired|cancell?ed|ditolak|declined|denied|"
    r"(?<!berhasil )diproses|unpaid|belum|tidak|not|false|time ?out|perlu (?:dibayar|pembayaran)|deferred|"
    r"masih (?:berjalan|terbuka)|rejected|(?:silakan|harap) bayar|(?:lakukan|selesaikan|ulangi) pembayaran|"
    r"bayar sebelum)\b")
CONDITION = rx(rf"{JIKA}\s(?:(?:{TX_WORD}|transfer|anda|kamu|your|is|masih|tidak|not|belum)\s){{0,6}}\w+")
PURCHASE = rx(r"\b(?:pembayaran|payment|qris|belanja)\b")
SHOP = rx(
    r"\b(?:warung|kedai|toko|kopi|coffee|kafe|kantin|kios|bakmi|rumah makan|"
    r"angkringan|mart|apotek|laundry|bakery|fotokopi|warteg|depot|parkir)\b")
# Table of known receipt labels: (kind, wording).
LABELS = (
    ("reference", r"(?:no\.?|nomor|kode) (?:ref\w*|pesanan|kartu|pembayaran|booking|transaksi|unik|nmid)|"
                  r"ref(?:erence|erensi)?(?: number)?|transaction id|id transaksi|merchant (?:id|number)|nmid"),
    ("merchant", r"(?:nama )?(?:toko(?=$| *[:=–—]| - )|merchant|penerima)|"
                 r"beneficiary|(?:di)?bayar ke|kepada|ke|paid to"),
    ("tx", r"(?:tanggal|tgl\.?) (?:transaksi|pembayaran|pesanan)|waktu transaksi|(?:transaction|payment) date"),
    ("date", r"tanggal|tgl\.?|waktu|date|time"),
    ("method", r"metode pembayaran|payment method|sumber dana"),
    ("tax", r"(?:nilai )?(?:pajak|ppn|pb1|tax)"),
    ("discount", r"(?:total )?(?:diskon(?: member)?|discount|potongan(?: (?!rp|idr)[a-z]+)?|voucher|promo|kupon)"),
    ("fee", r"(?:total )?biaya(?: (?!rp|idr)[a-z]+)?|(?:(?:service|delivery|admin) )?fee|service charge|"
            r"admin|service|(?:tambahan )?tip|ongkir|ongkos kirim|shipping cost|delivery|pembulatan"),
    ("other", r"(?:sisa |your )?(?:saldo|balance)(?: (?:awal|akhir|tersisa|kamu|\d+))?|(?:bonus )?cashback|"
              r"(?:jumlah )?poin(?: anda)?|koin(?: shopee(?: didapat)?)?|(?:kamu )?hemat|detail kartu|"
              r"harga item|info (?:waktu|tanggal)|(?:limit|batas) harian|plafon(?: \w+)?"),
    ("remaining", r"sisa(?: tagihan)?"),
    ("unit", r"harga (?:satuan|per \w+)|harga/\w+"),
    ("cash", r"(?:uang |bayar )?tunai|cash"),
    ("change", r"(?:uang )?kembali(?:an)?(?: tunai)?|change"),
    ("paid", r"paid amount|amount paid|(?:total )?(?:dibayar|paid)"),
    ("final", r"grand total|total bayar|jumlah bayar|total akhir"),
    ("total", r"total(?: (?:pembayaran|transaksi|belanja|tagihan|makanan|due))?|"
              r"order total|tarif(?: parkir)?|payment total|harga makanan"),
    ("payment", r"bayar"),
    ("count", r"jumlah(?: pembayaran)?"),
    ("nominal", r"nominal(?: transfer)?|amount"),
    ("subtotal", r"sub ?total"),
)
LABEL = rx("(?:" + "|".join(f"(?P<{k}>{w})" for k, w in LABELS) + r")(?=$|[ :=–—]|(?:rp|idr)\.?\s*\d)")
METHODS = (
    r"qris|kartu(?: debit| kredit)?|(?:debit|credit) card|debit(?: bca)?|e-wallet|"
    r"ovo(?: cash| points)?|gopay|shopeepay|dana|linkaja|bca|mandiri|bri|bni|seabank")
TENDER = rx(
    rf"(?:(?:di)?bayar (?:dengan |via |pakai |menggunakan )?|paid (?:with |by )?)?"
    rf"(?P<m>{METHODS})(?=$|[ :=–—]|rp|idr)[ :=–—]*(.*)")
METHOD_VAL = rx(rf"(?:saldo )?(?:{METHODS}|tunai|cash|saldo|card)")
HEADER = rx(
    r"gojek|gofood|grab(?:food|bike|pay)?(?: receipt)?|shopeefood|bca mobile|bank [a-z]+(?: [a-z]+)?|"
    r"(?:bukti|struk|rincian|detail) (?:pembayaran|transaksi|bayar|penjualan|pesanan)(?: qris)?|"
    r"(?:pembayaran|bayar) qris|trip summary|makan di tempat|mobil|(?:rp\.?|idr)? *\d[\d.,]* +(?:sisa )?saldo")
QTY_LINE = rx(
    r"total[ :=]+(?:(?:items?|qty)[ :=]+\d+|\d+ (?:items?|qty))|(?:[a-z][a-z0-9 &'.()/-]* )?"
    r"(?:\d{1,4} *[x×]|[x×] *\d{1,4})(?: .+)?|[a-z][a-z0-9 &'.()/-]* \d+(?:[.,]\d+)? *(?:kg|porsi|buah|lembar)")
PERSON = rx(
    r"\b(?:pelanggan|customer(?: name)?|payer|buyer|pemesan|pembeli|pembayar(?!an)|penumpang|driver|kurir|"
    r"mitra pengemudi|pengantar|kasir|pengirim|pengguna|pemilik(?: rekening| akun)?|pemegang(?: kartu)?|member|"
    r"nasabah|pendaftar|pengaju|atas nama|a\.? *n\b|diantar oleh|dibayar oleh|dikirim ke|tujuan(?: antar)?|"
    r"titik jemput|alamat(?: \w+)?|patokan(?: rumah)?|akun|rek(?:ening)?\b|telepon|penerima barang|"
    r"nama lengkap|kartu (?:atas nama|milik))")
NOTE = rx(r"catatan(?: transaksi)?|pesan(?: tanpa nilai)?|memo|keterangan(?: transfer)?")
NOTE_LINE = rx(rf"(?:{NOTE.pattern})(?=$| *[:=–—•-])")
ADDR_PHONE = rx(r"(?:jl|jln|jalan)\.?\s+\S.*|(?:wa )?(?:\+?62|08)[\d •‒–—()-]{6,}(?: \([^)]+\))?")
UNRELATED = rx(
    r"(?:(?:voucher|kupon|promo(?:si)?|diskon|masa|kartu|tanggal|waktu) )?"
    r"(?:berlaku|valid|exp(?:iry)?(?:\.| |$)|k[ea]daluw?arsa|jatuh tempo|due date|batas \w+|tukar sebelum|"
    r"berakhir|estimasi \w+|delivery (?:estimate|eta)|jadwal \w+|pengiriman|pengantaran|kedatangan|lahir|cetak|"
    r"akhir promo|pengambilan barang|payment deadline|promo(?:si)?\b|voucher\b|kupon\b|referensi\b)")
NON_MERCHANT = rx(
    rf"(?:{TX_WORD}|transfer|status|bukti|struk|tagihan|pesanan|order|rincian|detail|"
    r"metode|sumber|selesai|bagikan|unduh|simpan|lanjutkan|bayar|dibayar)\b")
FOOTER = rx(
    rf"(?:terima kasih|simpan bukti)\b|{JIKA}[^0-9]*\b(?:hubungi|bantuan|cek|periksa|contact|call|coba|lihat|tanya)\b|"
    rf"\b(?:hubungi|coba)\b[^0-9]*{JIKA}")
ITEM_SKIP = rx(r"(?:biaya|ongkos|potongan|limit|batas|plafon|subsidi|dompet|harga|detail|info|kode)\b")
DEBIT_QRIS = rx(r"(?:(?:di)?bayar \w+ |paid \w+ )?(?:qris|debit|kartu debit)\b")
PLAIN_PREV = {None, "success", "merchant", "calendar", "date", "tx", "currency", "shop", "price", "detail"}
ALIAS = {"paid": "final", "count": "nominal", "payment": "tender"}
SIMPLE = {"name", "number", "unknown", "calendar"}


def parse_amount(value, allow_zero=False):
    match = MONEY.fullmatch(value)
    if not match:
        return None
    digits = match[match.lastindex].replace(".", "").replace(",", "").lstrip("0")
    if not digits:
        return 0 if allow_zero else None
    return int(digits) if len(digits) <= 10 and int(digits) <= 1_000_000_000 else None


def is_tender_money(value):
    return bool((CURRENCY.match(value) or GROUPED.search(value)) and parse_amount(value))


def parse_date(value):
    match = DATE.fullmatch(value)
    if not match:
        return None
    y, m, d, first, _, mid, last = match.groups()
    if first:
        d, m = first, (mid if mid.isdecimal() else MONTHS.get(mid.lower(), 0))
        y = "20" + last if len(last) == 2 else last
    try:
        return date(int(y), int(m), int(d))
    except ValueError:
        return None


def unique(values):
    return next(iter(values)) if len(values) == 1 else None


def is_priced_item(line):
    if ":" in line or "=" in line or ITEM_SKIP.match(line):
        return False
    parts = line.rsplit(None, 2)
    if len(parts) >= 2 and is_tender_money(parts[-1]):
        head = line[: -len(parts[-1])].strip()
    elif len(parts) == 3 and CURRENCY.fullmatch(parts[-2]) and parse_amount(parts[-1]):
        head = parts[0]
    else:
        return False
    return bool(head and any(c.isalpha() for c in head) and not re.search(r"[a-z]I\b", head))


def valid_merchant(value):
    s = value.replace("_", " ")
    bad = (
        not value or any(c in value for c in ":=/@") or CURRENCY.search(value) or DATE_HINT.search(value)
        or sum(c.isdigit() for c in value) >= 8 or re.search(r"[*x]{3}[ -]?\d|\bpenerima\b", s, re.I)
        or PERSON.search(s) or NOTE.search(s) or HEADER.fullmatch(value) or NON_MERCHANT.match(value)
        or TENDER.fullmatch(value) or LABEL.fullmatch(value) or MONEY.fullmatch(value)
    )
    return not bad and any(c.isalpha() or ord(c) >= 0x1F000 for c in value)


def classify(line):
    if not line.isprintable():
        return "unknown", line
    if SUCCESS.fullmatch(line):
        return "success", line
    if parse_date(line):
        return "calendar", line
    if MONEY.fullmatch(line):
        return ("currency" if CURRENCY.match(line) else "number"), line
    if m := TENDER.fullmatch(line):
        if not m[2] or is_tender_money(m[2]):
            return "tender", m[2]
        if re.search(r"kartu|card", m[1], re.I) and re.fullmatch(r"[*xX•#0-9 -]{2,}", m[2]):
            return "detail", line
    if HEADER.fullmatch(line):
        return "detail", line
    if ADDR_PHONE.fullmatch(line) or "@" in line:
        return "person", line
    s = re.sub(r"^nama ", "", line, flags=re.I)
    if m := (PERSON.match(s) or re.match(r"dari(?: rekening)?", line, re.I)):
        tail = m.string[m.end() :]
        if not tail or tail[0] in " :=–—•-/":
            return "person", tail.lstrip(" :=–—•-/")
    if m := NOTE_LINE.match(line):
        return "person", line[m.end() :].lstrip(" :=–—•-")
    lbl = LABEL.match(line)
    rest = line[lbl.end() :].lstrip(" :=–—") if lbl else ""
    if UNRELATED.match(line):
        if lbl and lbl.lastgroup == "discount" and (not rest or MONEY.fullmatch(rest.lstrip("-− "))):
            return "discount", rest
        return "unrelated", line
    if lbl:
        if lbl.lastgroup == "method" and rest:
            return ("detail", line) if METHOD_VAL.fullmatch(rest) else ("unknown", line)
        return lbl.lastgroup, rest
    if QTY_LINE.fullmatch(line) or is_priced_item(line):
        return "price", line
    if not CURRENCY.search(line) and not DATE_HINT.search(line) and FOOTER.search(line):
        return "footer", line
    return ("name", line) if valid_merchant(line) else ("unknown", line)


def fits(field, kind, value):
    if field == "reference":
        return kind in ("name", "number", "unknown") and bool(re.fullmatch(r"[\w-]+", value))
    if field == "merchant":
        return kind == "name" and valid_merchant(value)
    if field in ("tx", "date"):
        return kind == "calendar"
    if field in ("fee", "discount", "tax"):
        return bool(MONEY.fullmatch(value.lstrip("-− ")) or (field == "tax" and value.endswith("%")))
    return is_tender_money(value) if field == "tender" else kind in ("currency", "number")


def fields(lines):
    rows, i = [classify(line) for line in lines], 0
    while i < len(rows):
        field, value = rows[i]
        i += 1
        kind, nxt = rows[i] if i < len(rows) else (None, "")
        if field in ("unrelated", "reference") and value:
            yield field, value
            sep = re.fullmatch(r"s/d|hingga|sampai|\d{1,2}:\d{2}(?: WIB)?", lines[i], re.I) if i < len(rows) else None
            step = 1 if kind == "calendar" else (2 if sep and i + 1 < len(rows) and rows[i + 1][0] == "calendar" else 0)
            if step:
                yield "unrelated_date", rows[i + step - 1][1]
                i += step
        elif value:
            yield field, value
        elif (
            field == "person" and kind in SIMPLE | {"detail", "tender"}
            or field == "method" and kind and METHOD_VAL.fullmatch(lines[i])
            or field == "reference" and kind in SIMPLE | {"currency"}
            or field == "discount" and kind == "calendar"
        ):
            yield ("unrelated_date" if kind == "calendar" else ("person" if field == "person" else "detail")), nxt
            i += 1
        elif field in ("person", "method"):
            yield "unknown", lines[i - 1]
        elif field == "tender" and not (kind in ("currency", "tender") or (kind == "number" and is_tender_money(nxt))):
            yield "detail", lines[i - 1]
        else:
            start = i - 1
            while i < len(rows) and not rows[i][1]:
                i += 1
            end = i + (i - start)
            pairs = list(zip(rows[start:i], rows[i:end]))
            bad_col = end > len(rows) or (end < len(rows) and rows[end][0] in ("number", "currency"))
            if bad_col or not all(fits(lbl, k, v) for (lbl, _), (k, v) in pairs):
                yield "invalid", ""
                return
            yield from ((lbl, v) for (lbl, _), (_, v) in pairs)
            i = end


def choose_amount(rows):
    a = {k: [] for k in ("total", "final", "nominal", "subtotal", "cash", "change", "tender")}
    plain, prev, base, delta = [], None, None, 0
    has_items = any(k in ("unit", "price") for k, _ in rows)
    proof = adjusted = fee_seen = has_pct = bad = False
    for field, value in rows:
        unk_money = field == "unknown" and (
            CURRENCY.search(value) or (not DATE_HINT.search(value) and BAD_NUM.search(value)))
        if field == "invalid" or unk_money:
            return None, False
        if field == "success":
            proof = True
        elif field == "remaining":
            bad = bad or parse_amount(value, True) != 0
        elif field in ("fee", "discount", "tax"):
            fee_seen, is_pct = True, field == "tax" and value.endswith("%")
            val = 0 if is_pct else parse_amount(value.lstrip("-−+ "), True)
            if val is None:
                return None, False
            if is_pct or (val and not (field == "tax" and a["cash"] and a["change"])):
                if a["tender"]:
                    return None, False
                has_pct = has_pct or is_pct
                delta += -val if field == "discount" or value.lstrip().startswith(("-", "−")) else val
                base = unique(set(a["subtotal"] or a["total"])) if base is None else base
                adjusted = True
                a["total"], a["final"] = [], []
        elif field in ("currency", "number", "price"):
            if any(a.values()) or (plain and field == "price"):
                return None, False
            if field == "currency" and prev in PLAIN_PREV:
                plain.append(parse_amount(value))
        elif field in a or field in ALIAS:
            val = parse_amount(value, field == "change")
            if field in ("count", "nominal") and not CURRENCY.match(value):
                val = None if field == "count" or has_items or not GROUPED.search(value) else val
            proof = proof or bool(field in ("tender", "paid") and val)
            key = ALIAS.get(field, field)
            if key == "final" and val is not None and not adjusted and a["total"] and val not in a["total"]:
                bad = True
            if key in ("total", "final", "tender") and val is not None:
                adjusted = False
            a[key].append(val)
        prev = "shop" if field == "name" and SHOP.search(value) else field

    total = unique(set(a["final"] or a["total"]))
    cash, change, tenders = a["cash"], a["change"], a["tender"]
    if len(set(a["final"])) > 1 or len(set(a["total"])) > 1 or adjusted or (tenders and (cash or change)):
        return None, False
    if cash and change:
        if len(cash) != 1 or len(change) != 1 or None in cash + change or cash[0] - change[0] != total:
            return None, False
        proof = True
    if not proof:
        return None, False
    if tenders:
        if None in tenders or (len(tenders) > 1 and any(k == "payment" for k, _ in rows)):
            return None, False
        chosen = total if total is not None and sum(tenders) == total else (
            tenders[0] if total is None and len(tenders) == 1 else None)
    else:
        picks = [a[k] for k in ("final", "total", "nominal", "subtotal") if a[k]]
        chosen = (None if picks[0] is a["subtotal"] and fee_seen else unique(set(picks[0]))) if picks else (
            plain[0] if len(plain) == 1 else None)
    math_bad = fee_seen and not has_pct and base is not None and base + delta != chosen
    return (None, False) if chosen is None else (chosen, not (bad or math_bad))


def has_purchase(lines, rows):
    kinds = {k for k, _ in rows}
    if kinds & {"price", "unit"} or {"cash", "change"} <= kinds:
        return True
    return ("tender" in kinds and any(DEBIT_QRIS.match(l) for l in lines)) or any(
        PURCHASE.search(l) and not re.match(r"metode pembayaran|payment method", l, re.I)
        for l in lines if not PERSON.match(l))


def read_receipt(text: str) -> Receipt:
    cleaned = "\n".join(
        " ".join(l.split()) for l in re.sub(r"[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff]", "", text).splitlines())
    lines = [l.strip() for l in CONDITION.sub("jika", cleaned).splitlines() if l.strip()]
    rows = list(fields(lines))

    merchants, names = set(), []
    dates = {"tx": set(), "date": set(), "calendar": set()}
    clear_lines, date_problem, prev = True, False, None
    till = any(k in ("cash", "price") for k, _ in rows)
    for i, (field, value) in enumerate(rows):
        clear_lines = clear_lines and field not in ("unknown", "invalid")
        if field == "merchant":
            val = value.removeprefix("- ")
            merchants.add(val if valid_merchant(val) else None)
        elif field == "name":
            names.append((i, prev, value))
        if field in dates:
            if day := parse_date(value):
                dates[field].add(day)
            else:
                date_problem = True
        elif field in ("unknown", "name", "detail", "person", "footer", "success") and DATE_HINT.search(value):
            date_problem = True
        prev = field

    after_success = {v for _, p, v in names if p == "success"}
    first = names[0][2] if names and names[0][0] == 0 and (till or not any(p == "name" for _, p, _ in names)) else None
    name = unique(merchants or after_success or {first})
    winning = dates["tx"] or dates["date"] or dates["calendar"]
    is_blocked = bool(BLOCKED.search(" ".join(lines)))
    amount, amount_clear = (None, False) if is_blocked else choose_amount(rows)
    if merchants:
        name_clear = None not in merchants and len(merchants) == 1 and not names
    else:
        name_clear = not names or (
            len(names) == 1 and (names[0][0] == 0 or names[0][1] in ("success", "detail"))
            and (bool(SHOP.search(names[0][2])) or has_purchase(lines, rows)))
    is_clear = bool(
        not is_blocked and clear_lines and name_clear and amount_clear
        and amount is not None and not date_problem and len(winning) <= 1)
    return Receipt(amount, name[:100].rstrip() if name else None, unique(winning), is_clear)
