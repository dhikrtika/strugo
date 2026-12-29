import re
from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class Receipt:
    amount: int | None
    merchant: str | None
    spent_on: date | None
    is_clear: bool = False


# Match whole amounts so a broken number cannot yield a valid prefix.
MONEY = re.compile(
    r"(?:rp\.?|idr)? *(?:([0-9]{1,3}(?:\.[0-9]{3})+)(?:,00)?|([0-9]{1,3}(?:,[0-9]{3})+)(?:\.00)?|"
    r"([0-9]+)(?:[.,]00)?)(?: *[\U0001F300-\U0001FAFF\ufe0f]+)?", re.I,
)
CURRENCY = re.compile(r"(?:rp\.?|idr)(?![a-z])", re.I)
GROUPED = re.compile(r"[.,][0-9]{3}(?!\d)")
MONTHS = {
    name: num for num, group in enumerate((
        "januari january", "februari february", "maret march", "april", "mei may", "juni june",
        "juli july", "agustus august agt", "september sept", "oktober october", "november", "desember december",
    ), 1) for word in group.split() for name in (word, word[:3])
}
DATE = re.compile(
    r"(?:(?:senin|selasa|rabu|kamis|jum'?at|sabtu|minggu|ahad|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?),? )?"
    r"(?:([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})|([0-9]{1,2})([./-]| )([0-9]{1,2}|[a-z]{3,9})\5([0-9]{4}|[0-9]{2}))"
    r"(?:(?:,? | • |-)\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?: (?:WIB|WITA|WIT|[AP]M|\d+\.\d+\.\d+))?)?", re.I,
)
LOOKS_LIKE_DATE = re.compile(
    r"\b(?:19|20)\d{2}\b|\b\d{1,2}[./•-]\d{1,2}[./•-]\d{2,4}\b|\b\d{1,2} (?:jan|feb|mar|apr|mei|may|jun|jul|agu|agt|aug|sep|okt|oct|nov|des|dec)[a-z]*\b", re.I,
)
# Normalize hidden chars, OCR lookalikes and spaced letters for safety checks.
HIDDEN = re.compile(r"[\u200b\u200c\ufeff\u00ad]|(?<=\w)\u200d|\u200d(?=\w)")
SPACED = re.compile(r"(?:\b[a-zA-Z] ){2,}[a-zA-Z]\b")
LEET = re.compile(r"(?<=[A-Za-z])[0135]|[0135](?=[A-Za-z])")
LEET_MAP = str.maketrans("0135", "oles")
# Paid status vs confirm screens, unpaid/failed bills, refunds, returns, top-ups and incoming money.
SUCCESS = re.compile(
    r"(?:[\U0001F300-\U0001FAFF\ufe0f✅ ]+)?(?:(?:struk|bukti|status|pembayaran|transaksi|payment|transaction|transfer|qris|qr|pesanan)[ :=]+){0,4}"
    r"(?:(?:anda|is) )?(?:berhasil|sukses|lunas|paid|approved|disetujui|successful|success|succeeded|completed|selesai)"
    r"(?: diproses| pembayaran| transaksi| payment| transaction| (?:by|with) (?:card|qris|gopay|ovo|dana|shopeepay|linkaja))?[!. ✅\U0001F300-\U0001FAFF\ufe0f]*", re.I,
)
BLOCKED = re.compile(
    r"\b(?:konfirmasi|confirm(?:ation| payment| transaction)?|(?:masukkan|input|enter|verify) pin|geser untuk bayar|slide to pay|tekan bayar|"
    r"lanjut(?:kan)? (?:pembayaran|bayar)|refund(?:ed)?|pengembalian(?: dana)?|di ?kembalikan|reversal|reversed|void(?:ed)?|retur(?: penjualan)?|"
    r"return(?:ed)?|top[ -]?up|isi (?:ulang )?saldo|saldo (?:berhasil )?ditambahkan|(?:dana|uang|transfer) masuk|diterima dari|received from|incoming|"
    r"(?:uang|dana|pembayaran|qris|transfer) (?:qris )?di ?terima|menerima (?:uang|dana|transfer|pembayaran)|gagal|dibatalkan|batal|menunggu|menanti|"
    r"pending|failed|failure|unsuccessful|ditunda|tertunda|ditangguhkan|dalam proses|awaiting|(?<!tanggal )k[ea]daluw?arsa|expired|cancelled|canceled|"
    r"ditolak|declined|denied|(?<!berhasil )diproses|processing|unpaid|belum|tidak|not|false|time ?out|payment required|pay now|bayar sekarang|"
    r"perlu (?:dibayar|pembayaran)|deferred|masih berjalan|outstanding|in progress|on hold|dibekukan|rejected|dalam verifikasi|masih terbuka|"
    r"(?:silakan|harap|mohon) bayar|(?:lakukan|selesaikan|ulangi) pembayaran|bayar sebelum|bayar di tempat|dibayar saat)\b", re.I,
)
CONDITION = re.compile(r"\b(?:jika|apabila|bila|kalau|if)\s(?:(?:pembayaran|transaksi|payment|transaction|transfer|anda|kamu|your|is|masih|tidak|not|belum)\s){0,6}\w+", re.I)
SHOP = re.compile(r"(?:warung|kedai|toko|kopi|kantin|kios|bakmi|rumah makan|angkringan|es|soto|sate|mie|mi|nasi|bubur|roti|kue|ayam|bakso)\b", re.I)
# Labels, payment methods, headers, personal details and unrelated date headings.
LABEL = re.compile(
    r"(?:(?P<reference>no\.? ref(?:erensi)?|nomor referensi|kode referensi|ref(?:erence|erensi)?(?: number)?|transaction id|id transaksi|"
    r"merchant (?:id|number|no)|no\.? (?:pesanan|order|transaksi|struk|kartu)|nomor kartu|nmid|mid|kode (?:pembayaran|booking|transaksi|unik|nmid))|"
    r"(?P<merchant>nama toko|toko(?=$| *[:=–—]| - )|(?:nama )?(?:merchant|penerima)|beneficiary|(?:di)?bayar ke|kepada|ke|payee|paid to)|"
    r"(?P<transaction>(?:tanggal|tgl\.?|waktu) (?:transaksi|pembayaran|pesanan)|(?:transaction|payment|order) (?:date|time))|"
    r"(?P<date>tanggal|tgl\.?|waktu|date|time)|(?P<tax>(?:total|nilai) (?:pajak|ppn|pb1|tax)|pajak|ppn|pb1|tax)|"
    r"(?P<discount>(?:total )?(?:diskon(?: member)?|discount|potongan(?: diskon| ongkir| member)?|voucher|promo|kupon|coupon))|(?P<rounding>pembulatan)|"
    r"(?P<fee>(?:total )?(?:biaya(?: admin(?:istrasi)?| layanan| aplikasi| transfer| pengiriman| penanganan| ongkir| tas| bungkus)?|"
    r"(?:service |delivery |admin |shipping )?(?:fee|charge)|admin|service|tambahan tip|tip|ongkir|ongkos kirim|shipping|delivery))|"
    r"(?P<other>(?:sisa |your )?(?:saldo|balance|tagihan)(?: awal| akhir| tersisa| kamu)?|(?:bonus )?cashback|(?:jumlah )?poin(?: anda)?|points?|"
    r"koin(?: shopee(?: didapat)?)?|(?:kamu )?hemat|sisa)|(?P<extra>detail kartu|harga item|info (?:waktu|tanggal)|sisa saldo \d+|limit harian|batas harian|plafon(?: bulanan)?)|"
    r"(?P<unit>harga satuan|unit price|harga per \w+|harga/\w+)|(?P<cash>(?:uang |bayar )?tunai|cash)|(?P<change>(?:uang )?kembali(?:an)?(?: tunai)?|change)|"
    r"(?P<paid>paid amount|amount paid|(?:total )?(?:dibayar|paid))|(?P<final>grand total|total bayar|jumlah bayar|total akhir)|"
    r"(?P<total>total(?: pembayaran| transaksi| belanja| tagihan| makanan| payment| amount| due)?|order total|tarif(?: parkir)?|payment total|transaction total|bill total|harga makanan)|"
    r"(?P<payment>bayar)|(?P<count>jumlah(?: pembayaran)?)|(?P<nominal>nominal(?: pembayaran| transfer)?|amount)|(?P<subtotal>sub ?total))(?=$|[ :=–—]|(?:rp|idr)\.?\s*\d)", re.I,
)
METHODS = (
    r"qris|kartu(?: debit| kredit)?|(?:debit|credit) card|debit(?: (?:bca|mandiri|bri|bni))?|kredit|e[ -]?wallet|ovo(?: cash| points)?|"
    r"gopay|shopeepay|dana|linkaja|bca|mandiri|bri|bni|bsi|cimb|permata|danamon|btn|seabank|jago|jenius|blu|ocbc|maybank|mega|panin|uob|dbs|btpn"
)
TENDER = re.compile(rf"(?:(?:di)?bayar (?:dengan |via |pakai |menggunakan )?|paid (?:with |by )?)?(?P<m>{METHODS})(?=$|[ :=–—]|rp|idr)[ :=–—]*(.*)", re.I)
HEADER = re.compile(
    r"(?:gojek|gofood|grab(?:food|bike|pay)?(?: receipt)?|shopeefood|flip|m-bca|bca mobile|livin'? mandiri|brimo|bank [a-z]+(?: [a-z]+)?|"
    r"(?:bukti|struk|rincian|detail) (?:pembayaran|transaksi|bayar|penjualan|pesanan)(?: qris)?|(?:pembayaran|bayar) qris|trip summary|"
    r"makan di tempat|dine in|take away|mobil|motor|(?:rp\.?|idr)? *\d[\d.,]* +(?:sisa )?(?:saldo|balance|cashback|poin))", re.I,
)
METHOD_HEAD = re.compile(r"(?:metode pembayaran|payment method|sumber dana)(?:[ :=–—]+(.*))?", re.I)
METHOD_VAL = re.compile(rf"(?:saldo )?(?:{METHODS}|tunai|cash|saldo|card)", re.I)
QTY_LINE = re.compile(
    r"total[ :=]+(?:(?:items?|qty)[ :=]+\d+|\d+ (?:items?|qty))|(?:[a-z][a-z0-9 &'.()/-]* )?(?:\d{1,4} *[x×]|[x×] *\d{1,4})(?: .+)?|"
    r"[a-z][a-z0-9 &'.()/-]* \d+(?:[.,]\d+)? *(?:kg|pcs|porsi|buah|lembar)", re.I,
)
PERSON_KEYS = (
    r"pelanggan|customer(?: name)?|payer|buyer|pemesan|pembeli|pembayar|penumpang|driver|kurir|mitra pengemudi|pengemudi|pengantar|"
    r"passenger|courier|rider|kasir|cashier|pengirim|sender|user|pengguna|pemilik(?: rekening| akun)?|penyetor|pemegang(?: kartu)?|member|"
    r"anggota|nasabah|pendaftar|pengaju|penanggung(?: jawab)?|atas nama|a\.? *n\b|diantar oleh|dibayar oleh|dikirim ke|tujuan(?: antar)?|"
    r"titik jemput|alamat(?: pengantaran| pengiriman)?|patokan(?: rumah)?|akun|account|rek(?:ening)?\b|kontak|contact|telp|telepon|ponsel|hp\b|phone|email|surel"
)
PERSON_HEAD = re.compile(
    rf"(?:(?:(?:nama )?(?:{PERSON_KEYS}|lengkap)(?:\s*/\s*\w+)?|a\.? *n\.?|dari(?: rekening)?|penerima (?:paket|barang)|kartu (?:atas nama|milik))"
    r"(?=$|[ :=–—•-])(?:[ :=–—•-]+(.*))?|(?:catatan(?: transaksi)?|pesan(?: tanpa nilai)?|memo|keterangan(?: transfer)?|notes?|message)(?: *[:=–—•-]+ *(.*))?)", re.I,
)
PERSON_WORD = re.compile(rf"@|[*x]{{3}}[ -]?\d|\b(?:{PERSON_KEYS}|diantar|dikirim|address|recipient|penerima|nama lengkap|catatan|pesan|memo|keterangan)", re.I)
ADDRESS_PHONE = re.compile(r"(?:jl|jln|jalan)\.?\s+\S.*|(?:wa |telp\.? |hp )?(?:\+?62|08)[\d •‒–—()-]{6,}(?: \([^)]+\))?", re.I)
UNRELATED = re.compile(
    r"(?:(?:voucher|kupon|promo(?:si)?|diskon|masa|kartu) )?(?:berlaku|valid|exp(?:iry|ires?)?(?:\.| |$)|k[ea]daluw?arsa|jatuh tempo|due date|"
    r"batas (?:pembayaran|penukaran|pemakaian|transaksi)|tukar sebelum|berakhir|estimasi (?:pengiriman|pengantaran)|delivery (?:estimate|eta)|"
    r"jadwal pengambilan|tanggal (?:jatuh tempo|k[ea]daluw?arsa|pengiriman|pengantaran|lahir|cetak|promo|akhir promo)|waktu (?:pengantaran|kedatangan)|"
    r"pengambilan barang|jadwal berikutnya|payment deadline|masa promosi|promo(?:si)?\b|voucher\b|kupon\b|referensi\b)", re.I,
)
NON_MERCHANT = re.compile(r"(?:pembayaran|transaksi|transfer|payment|transaction|status|bukti|struk|tagihan|pesanan|order|rincian|detail|metode|sumber|selesai|bagikan|unduh|simpan|lanjutkan|bayar|dibayar)\b", re.I)
FOOTER = re.compile(r"(?:terima kasih|thank you|thanks|simpan (?:struk|bukti)|bukti ini sah)\b", re.I)


def parse_amount(value, allow_zero=False):
    match = MONEY.fullmatch(value)
    digits = match[match.lastindex].replace(".", "").replace(",", "").lstrip("0") if match else None
    if digits is None:
        return None
    return (0 if allow_zero else None) if not digits else (int(digits) if len(digits) <= 10 and int(digits) <= 1_000_000_000 else None)


def is_tender_money(value):
    return bool((CURRENCY.match(value) or GROUPED.search(value)) and parse_amount(value))


def parse_date(value):
    match = DATE.fullmatch(value)
    if not match:
        return None
    year, month, day, first, _, middle, last = match.groups()
    if first:
        day, month, year = first, (middle if middle.isdecimal() else MONTHS.get(middle.lower(), 0)), ("20" + last if len(last) == 2 else last)
    try:
        return date(int(year), int(month), int(day))
    except ValueError:
        return None


def normalize_check(text):
    text = re.sub(r"[_·•/–—-]+", " ", HIDDEN.sub("", text))
    text = re.sub(r"(?<=[a-z])I(?=[a-z])", "l", re.sub(r"(?<=[A-Z])l(?=[A-Z])", "I", text))
    return SPACED.sub(lambda m: m[0].replace(" ", ""), LEET.sub(lambda m: m[0].translate(LEET_MAP), text))


def blocked(lines):
    checked = []
    for index, line in enumerate(lines):
        # Keep shop nicknames like "Warung Gagal Diet" or "Batal Lapar".
        nickname = SHOP.match(line) and re.fullmatch(r"\w+ (?:gagal \w+(?: \w+)?|pending)", line, re.I)
        after_success = index and SUCCESS.fullmatch(lines[index - 1])
        if (nickname or after_success and re.fullmatch(r"Batal [A-Z]\w+", line)) and not re.search(
            r"\b(?:otomatis|status|pesanan|transfer|bayar|pembayaran|transaksi|payment|transaction)\b", line, re.I
        ):
            line = re.sub(r"\b(?:gagal|batal|pending)\b", "", line, flags=re.I)
        checked.append(normalize_check(line))
    return bool(BLOCKED.search(" ".join(checked)))


def is_priced_item(line):
    if ":" in line or "=" in line or re.match(r"(?:biaya|ongkos|potongan|limit|batas|plafon|subsidi|dompet|harga|detail|info|kode)\b", line, re.I):
        return False
    parts = line.rsplit(None, 2)
    if len(parts) >= 2 and is_tender_money(parts[-1]):
        prefix = line[: len(line) - len(parts[-1])].strip()
    elif len(parts) == 3 and parts[-2].lower().rstrip(".") in ("rp", "idr") and parse_amount(parts[-1]):
        prefix = parts[0]
    else:
        return False
    return bool(prefix and any(c.isalpha() for c in prefix) and not re.search(r"[a-z]I\b", prefix))


def valid_merchant(value):
    return bool(
        value and not any(c in value for c in ":=/") and not CURRENCY.search(value) and not SPACED.search(value)
        and sum(c.isdigit() for c in value) < 8 and not LOOKS_LIKE_DATE.search(value)
        and not PERSON_WORD.search(normalize_check(value)) and not HEADER.fullmatch(value) and not NON_MERCHANT.match(value)
        and not (TENDER.fullmatch(value) or LABEL.fullmatch(value) or MONEY.fullmatch(value))
        and any(c.isalpha() or ord(c) >= 0x1F000 for c in value)
    )


def classify(line):
    if SUCCESS.fullmatch(line): return "success", line
    if parse_date(line): return "calendar", line
    if MONEY.fullmatch(line): return ("currency" if CURRENCY.match(line) else "number"), line
    if tender := TENDER.fullmatch(line):
        method, rest = tender["m"].lower(), tender[2]
        if not rest or is_tender_money(rest): return "tender", rest
        if ("kartu" in method or "card" in method) and re.fullmatch(r"[*xX•#0-9 -]{2,}", rest): return "detail", line
    if HEADER.fullmatch(line): return "detail", line
    if method := METHOD_HEAD.fullmatch(line):
        val = (method[1] or "").strip()
        return ("method_head", "") if not val else (("detail", line) if METHOD_VAL.fullmatch(val) else ("unknown", line))
    if ADDRESS_PHONE.fullmatch(line) or "@" in line: return "person", line
    if person := PERSON_HEAD.fullmatch(line):
        return ("person", person[1] or person[2]) if (person[1] or person[2]) else ("person_head", "")
    # Match unrelated date headings before labels unless it is a discount with money.
    if UNRELATED.match(line):
        lbl = LABEL.match(line)
        rest = line[lbl.end():].lstrip(" :=–—") if lbl else ""
        return ("discount", rest) if lbl and lbl.lastgroup == "discount" and (not rest or MONEY.fullmatch(rest.lstrip("-− "))) else ("unrelated", line)
    if label := LABEL.match(line): return label.lastgroup, line[label.end():].lstrip(" :=–—")
    if QTY_LINE.fullmatch(line) or is_priced_item(line): return "price", line
    if not CURRENCY.search(line) and not LOOKS_LIKE_DATE.search(line) and (
        FOOTER.match(line) or (re.search(r"\b(?:jika|apabila|bila|kalau|if)\b", line, re.I) and re.search(r"\b(?:hubungi|bantuan|cek|periksa|contact|call|coba|lihat|tanya)\b", line, re.I))
    ): return "footer", line
    return ("name", line) if valid_merchant(line) else ("unknown", line)


def fits(field, kind, value):
    if field == "reference": return kind in ("name", "number", "unknown") and bool(re.fullmatch(r"[\w-]+", value))
    if field == "merchant": return kind == "name" and valid_merchant(value)
    if field in ("transaction", "date"): return kind == "calendar"
    if field in ("fee", "discount", "rounding", "tax"):
        return bool(MONEY.fullmatch(value.lstrip("-− ")) or (field == "tax" and value.endswith("%")))
    return is_tender_money(value) if field == "tender" else kind in ("currency", "number")


def fields(lines):
    rows, index = [classify(line) for line in lines], 0
    while index < len(rows):
        field, value = rows[index]
        index += 1
        kind, nxt = rows[index] if index < len(rows) else (None, "")
        if field in ("unrelated", "reference") and value:
            yield field, value
            if kind == "calendar":
                yield "unrelated_date", nxt
                index += 1
            elif index + 1 < len(rows) and re.fullmatch(r"(?:s/d|hingga|sampai|\d{1,2}:\d{2}(?: WIB)?)", lines[index], re.I) and rows[index + 1][0] == "calendar":
                yield "unrelated_date", rows[index + 1][1]
                index += 2
        elif field == "person_head" and kind in ("name", "number", "unknown", "detail", "tender", "calendar"):
            yield ("unrelated_date" if kind == "calendar" else "person"), nxt
            index += 1
        elif field == "method_head" and kind and METHOD_VAL.fullmatch(lines[index]):
            yield "detail", nxt
            index += 1
        elif field in ("person_head", "method_head"): yield "unknown", lines[index - 1]
        elif value: yield field, value
        elif field == "tender" and not (kind in ("currency", "tender") or (kind == "number" and is_tender_money(nxt))):
            yield "detail", lines[index - 1]
        elif field == "reference" and kind in ("name", "number", "currency", "unknown", "calendar") or field == "discount" and kind == "calendar":
            yield ("unrelated_date" if kind == "calendar" else "detail"), lines[index - 1]
            index += 1
        else:
            # Pair empty column headings with the same number of values below.
            start = index - 1
            while index < len(rows) and not rows[index][1]: index += 1
            labels, end = rows[start:index], index + (index - start)
            if end > len(rows) or (end < len(rows) and rows[end][0] in ("number", "currency")):
                yield "invalid", ""
                return
            for (lbl, _), (k, v) in zip(labels, rows[index:end]):
                if not fits(lbl, k, v):
                    yield "invalid", ""
                    return
                yield lbl, v
            index = end


def unique(values):
    return next(iter(values)) if len(values) == 1 else None


def choose_amount(rows):
    amounts = {k: [] for k in ("total", "final", "nominal", "subtotal", "cash", "change", "tender")}
    cash, change, tenders = amounts["cash"], amounts["change"], amounts["tender"]
    plain, base, delta = [], None, 0
    proof = adjusted = fee_seen = has_pct = math_bad = conflict = False
    previous, has_items = None, any(k in ("unit", "price") for k, _ in rows)
    for field, value in rows:
        if field == "invalid" or (field == "unknown" and (CURRENCY.search(value) or (not LOOKS_LIKE_DATE.search(value) and re.search(r"(?:^| )\d[\d.,]{2,}$", value)))):
            return None, False
        if field == "success": proof = True
        elif field in ("fee", "discount", "rounding", "tax"):
            fee_seen, is_pct = True, field == "tax" and value.endswith("%")
            val = 0 if is_pct else parse_amount(value.lstrip("-−+ "), True)
            info_tax = field == "tax" and cash and change
            if val is None or ((is_pct or val != 0) and tenders and not info_tax): return None, False
            if is_pct or (val != 0 and not info_tax):
                adjusted, has_pct = True, has_pct or is_pct
                delta += -val if field == "discount" or (field == "rounding" and value.startswith(("-", "−"))) else val
                for k in ("total", "final"): amounts[k].clear()
        elif field in ("currency", "number", "price"):
            if any(amounts.values()) or (plain and field == "price"): return None, False
            if field == "currency" and previous in (None, "success", "merchant", "calendar", "date", "transaction", "currency", "shop", "price", "detail"):
                plain.append(parse_amount(value))
        elif field in amounts or field in ("paid", "count", "payment"):
            amount = parse_amount(value, allow_zero=field == "change")
            if field in ("count", "nominal") and not CURRENCY.match(value) and (field == "count" or has_items or not GROUPED.search(value)):
                amount = None
            proof = proof or bool(field in ("tender", "paid") and amount)
            key = {"paid": "final", "count": "nominal", "payment": "tender"}.get(field, field)
            if key in ("total", "final") and amount is not None:
                math_bad = math_bad or (adjusted and base is not None and not has_pct and amount != base + delta)
                conflict = conflict or (not adjusted and key == "final" and bool(amounts["total"]) and amount not in amounts["total"])
                base, delta, has_pct, adjusted = amount, 0, False, False
            elif key in ("subtotal", "nominal") and amount is not None: base = amount
            elif key == "tender" and amount is not None: adjusted = False
            amounts[key].append(amount)
        previous = "shop" if field == "name" and SHOP.match(value) else field

    finals, totals = amounts["final"], amounts["total"]
    if len(set(finals)) > 1 or len(set(totals)) > 1: return None, False
    total = unique(set(finals or totals))
    if cash and change:
        if len(cash) != 1 or len(change) != 1 or None in cash + change or cash[0] - change[0] != total: return None, False
        proof = True
    if not proof or adjusted or (tenders and (cash or change)): return None, False
    if tenders:
        if None in tenders or (len(tenders) > 1 and any(k == "payment" for k, _ in rows)): return None, False
        if total is not None: return (total, not math_bad and not conflict) if sum(tenders) == total else (None, False)
        if len(tenders) == 1: return tenders[0], (not math_bad and (base is None or not delta or has_pct or tenders[0] == base + delta))
        expected = base + delta if base is not None and delta and not has_pct else None
        return (expected, not math_bad) if expected is not None and sum(tenders) == expected else (None, False)
    for field in ("final", "total", "nominal", "subtotal"):
        if amounts[field]:
            val = None if field == "subtotal" and fee_seen else unique(set(amounts[field]))
            return val, (val is not None and not math_bad and not conflict)
    return (plain[0], not math_bad) if len(plain) == 1 else (None, False)


def read_receipt(text: str) -> Receipt:
    has_hidden = bool(HIDDEN.search(text))
    cleaned = re.sub(r"[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff]", "", "\n".join(" ".join(l.split()) for l in text.splitlines()))
    lines = [line.strip() for line in CONDITION.sub("jika", cleaned).splitlines() if line.strip()]
    rows = list(fields(lines))
    merchants, names, invalid_merchant = set(), [], False
    dates = {"transaction": set(), "date": set(), "calendar": set()}
    clear_lines, date_problem, till = True, False, any(k in ("cash", "price") for k, _ in rows)
    previous, first, after_success = None, None, set()
    for index, (field, value) in enumerate(rows):
        if field in ("unknown", "invalid", "extra"): clear_lines = False
        if field == "merchant":
            val = value.removeprefix("- ")
            merchants.add(val if valid_merchant(val) else None)
            invalid_merchant = invalid_merchant or not valid_merchant(val)
        elif field == "name":
            names.append((index, previous, value))
            if previous == "success": after_success.add(value)
            elif index == 0: first = value
            elif previous == "name" and not till: first = None
        if field in dates:
            if day := parse_date(value): dates[field].add(day)
            else: date_problem = True
        elif field in ("unknown", "name", "detail", "person", "footer", "success") and LOOKS_LIKE_DATE.search(value):
            date_problem = True
        previous = field
    name = unique(merchants or after_success or {first})
    winning = dates["transaction"] or dates["date"] or dates["calendar"]
    is_blocked = blocked(lines)
    amount, amount_clear = (None, False) if is_blocked else choose_amount(rows)
    name_clear = (not invalid_merchant and len(merchants) == 1 and not names) if merchants else (
        len(names) == 0 or (len(names) == 1 and (names[0][0] == 0 or names[0][1] in ("success", "detail")))
    )
    is_clear = bool(not has_hidden and not is_blocked and clear_lines and name_clear
                    and not (date_problem or len(winning) > 1) and amount_clear and amount is not None)
    return Receipt(amount, name[:100].rstrip() if name else None, unique(winning), is_clear)
