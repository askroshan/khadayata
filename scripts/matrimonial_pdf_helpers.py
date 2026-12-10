"""Stdlib-only formatting and normalization helpers for monthly matrimonial PDFs."""

from __future__ import annotations

import re
from datetime import date, datetime, timezone
from typing import Any

COUNTRY_DIAL_CODES: dict[str, str] = {
    "usa": "1",
    "us": "1",
    "united states": "1",
    "united states of america": "1",
    "canada": "1",
    "ca": "1",
    "india": "91",
    "in": "91",
    "ind": "91",
    "bharat": "91",
    "uk": "44",
    "united kingdom": "44",
    "gb": "44",
    "australia": "61",
    "au": "61",
    "new zealand": "64",
    "nz": "64",
    "uae": "971",
    "united arab emirates": "971",
    "dubai": "971",
    "qatar": "974",
    "germany": "49",
    "de": "49",
    "singapore": "65",
    "sg": "65",
    "france": "33",
    "fr": "33",
}

# Longest prefixes first so 3-digit codes match before 1-digit or 2-digit prefixes.
KNOWN_COUNTRY_PREFIXES: tuple[str, ...] = (
    "971",
    "974",
    "965",
    "966",
    "968",
    "973",
    "353",
    "254",
    "91",
    "44",
    "61",
    "64",
    "49",
    "33",
    "65",
    "31",
    "41",
    "27",
    "60",
    "1",
)

TRUNK_ZERO_CODES = {"44", "61", "64", "49", "33"}
NULL_LIKE_TEXT = {"", "none", "nan", "null", "undefined"}
UNASSIGNED_NANP_INDIAN_PREFIXES = {
    "755", "756", "942", "960", "966", "975", "976", "981", "982", "983", "987",
}
GUJARATI_KNOWN_TERMS = {
    "ગુજરાત": "Gujarat",
    "મહારાષ્ટ્ર": "Maharashtra",
    "અન્ય": "Other",
    "ઉમરેઠ": "Umreth",
}
_GUJ_VOWELS = {
    "અ": "a", "આ": "aa", "ઇ": "i", "ઈ": "ee", "ઉ": "u", "ઊ": "oo",
    "ઋ": "ri", "એ": "e", "ઐ": "ai", "ઓ": "o", "ઔ": "au", "ઍ": "e", "ઑ": "o",
}
_GUJ_CONSONANTS = {
    "ક": "k", "ખ": "kh", "ગ": "g", "ઘ": "gh", "ઙ": "ng",
    "ચ": "ch", "છ": "chh", "જ": "j", "ઝ": "jh", "ઞ": "ny",
    "ટ": "t", "ઠ": "th", "ડ": "d", "ઢ": "dh", "ણ": "n",
    "ત": "t", "થ": "th", "દ": "d", "ધ": "dh", "ન": "n",
    "પ": "p", "ફ": "f", "બ": "b", "ભ": "bh", "મ": "m",
    "ય": "y", "ર": "r", "લ": "l", "વ": "v", "શ": "sh",
    "ષ": "sh", "સ": "s", "હ": "h", "ળ": "l",
}
_GUJ_MATRAS = {
    "ા": "a", "િ": "i", "ી": "i", "ુ": "u", "ૂ": "u",
    "ૃ": "ri", "ે": "e", "ૈ": "ai", "ો": "o", "ૌ": "au",
    "ૅ": "e", "ૉ": "o",
}
_GUJ_DIGITS = str.maketrans("૦૧૨૩૪૫૬૭૮૯", "0123456789")
MONTH_NAMES = (
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
)


def transliterate_gujarati_to_latin(text: str) -> str:
    """Convert Gujarati Unicode text to readable ASCII/Latin so ReportLab Helvetica never renders tofu."""
    if not any("\u0a80" <= ch <= "\u0aff" for ch in text):
        return text
    out = text.translate(_GUJ_DIGITS)
    for guj, eng in GUJARATI_KNOWN_TERMS.items():
        out = out.replace(guj, eng)
    if not any("\u0a80" <= ch <= "\u0aff" for ch in out):
        return out

    res: list[str] = []
    i = 0
    n = len(out)
    while i < n:
        ch = out[i]
        if ch in _GUJ_VOWELS:
            res.append(_GUJ_VOWELS[ch])
        elif ch in _GUJ_CONSONANTS:
            base = _GUJ_CONSONANTS[ch]
            nxt = out[i + 1] if i + 1 < n else ""
            if nxt == "્":  # virama/halant suppresses inherent 'a'
                res.append(base)
                i += 1
            elif nxt in _GUJ_MATRAS:
                res.append(base + _GUJ_MATRAS[nxt])
                i += 1
            else:
                # Omit trailing schwa at word end unless single-consonant token
                word_end = (i + 1 >= n) or not ("\u0a80" <= nxt <= "\u0aff")
                res.append(base if (word_end and len(res) > 0 and res[-1] not in (" ", "\n", "\t")) else base + "a")
        elif ch == "ં":
            res.append("n")
        elif ch == "ઃ":
            res.append("h")
        elif ch in ("ઁ", "઼", "્"):
            pass
        elif "\u0a80" <= ch <= "\u0aff":
            pass
        else:
            res.append(ch)
        i += 1
    return re.sub(r"\s{2,}", " ", "".join(res)).strip()


def _clean_text(value: Any) -> str | None:
    if value is None:
        return None
    text = transliterate_gujarati_to_latin(str(value).strip())
    if text.lower() in NULL_LIKE_TEXT:
        return None
    return text


def format_list_or_text(value: Any) -> str | None:
    """Format Python lists or Postgres array literals like '{A,B}' into comma-separated text."""
    if value is None:
        return None
    if isinstance(value, (list, tuple)):
        parts = [_clean_text(item) for item in value]
        cleaned = [p for p in parts if p]
        return ", ".join(cleaned) if cleaned else None

    text = _clean_text(value)
    if not text:
        return None
    if text.startswith("{") and text.endswith("}"):
        inner = text[1:-1].strip()
        if not inner:
            return None
        items = [part.strip().strip('"') for part in inner.split(",")]
        cleaned = [i for i in items if i and i.lower() not in NULL_LIKE_TEXT]
        return ", ".join(cleaned) if cleaned else None
    return text


def _split_country_prefix(full_digits: str) -> tuple[str | None, str]:
    for prefix in KNOWN_COUNTRY_PREFIXES:
        if full_digits.startswith(prefix) and len(full_digits) - len(prefix) >= 7:
            return prefix, full_digits[len(prefix):]
    return None, full_digits


def format_e164_display(full_digits: str) -> str:
    prefix, subscriber = _split_country_prefix(full_digits)
    if prefix:
        return f"+{prefix} {subscriber}"
    return f"+{full_digits}"


def _split_phone_tokens(raw: str) -> list[str]:
    # Strip descriptive annotations like "( whatsapp only )" while keeping numeric area codes like "(647)".
    cleaned = re.sub(r"\([^)]*[a-zA-Z][^)]*\)", " ", raw)
    tokens: list[str] = []
    for chunk in re.split(r"[,;/\n]+", cleaned):
        chunk = chunk.strip()
        if not chunk:
            continue
        for sub in re.split(r"\s+(?=\+)", chunk):
            sub = sub.strip()
            if sub:
                tokens.append(sub)
    return tokens


def _parse_explicit_full_digits(token: str) -> tuple[bool, str]:
    trimmed = token.strip()
    has_plus = trimmed.startswith("+")
    digits = re.sub(r"\D", "", trimmed)
    if not has_plus and digits.startswith("00") and len(digits) >= 12:
        has_plus = True
        digits = digits[2:]
    return has_plus, digits


def extract_explicit_country_code_map(sibling_raws: list[str | None] | None) -> dict[str, str]:
    """Build subscriber-digits -> country-code map from sibling numbers with explicit country codes."""
    mapping: dict[str, str] = {}
    if not sibling_raws:
        return mapping
    for raw in sibling_raws:
        if not raw:
            continue
        for token in _split_phone_tokens(raw):
            has_plus, digits = _parse_explicit_full_digits(token)
            if len(digits) < 10:
                continue
            explicit_digits: str | None = None
            if has_plus:
                explicit_digits = digits
            elif len(digits) == 11 and any(digits.startswith(p) for p in ("1", "61", "44", "65", "33")):
                explicit_digits = digits
            elif len(digits) >= 12:
                explicit_digits = digits
            if not explicit_digits:
                continue
            prefix, subscriber = _split_country_prefix(explicit_digits)
            if prefix and subscriber:
                mapping[subscriber] = prefix
                stripped = subscriber.lstrip("0")
                if stripped:
                    mapping[stripped] = prefix
    return mapping


def _is_impossible_nanp_indian_mobile(ten_digits: str) -> bool:
    if len(ten_digits) != 10 or ten_digits[0] not in {"6", "7", "8", "9"}:
        return False
    if ten_digits[1] == "9":  # NANP N9X area codes are permanently reserved/unassigned
        return True
    return ten_digits[:3] in UNASSIGNED_NANP_INDIAN_PREFIXES


def normalize_single_phone(
    raw: str,
    country: str | None = None,
    sibling_map: dict[str, str] | None = None,
) -> str | None:
    """Normalize a single phone token into '+<country_code> <subscriber_digits>'."""
    has_plus, digits = _parse_explicit_full_digits(raw)
    if len(digits) < 7:
        return None

    default_code = COUNTRY_DIAL_CODES.get((country or "").strip().lower(), "1")
    sibling_map = sibling_map or {}

    if has_plus:
        if len(digits) == 11 and digits.startswith("1") and _is_impossible_nanp_indian_mobile(digits[1:]):
            full_digits = f"91{digits[1:]}"
        else:
            full_digits = digits
    elif digits.startswith("0"):
        stripped = digits.lstrip("0")
        if not stripped or len(stripped) < 7:
            return None
        if default_code in TRUNK_ZERO_CODES:
            full_digits = f"{default_code}{stripped}"
        elif default_code == "91":
            full_digits = f"91{stripped}"
        elif stripped in sibling_map:
            full_digits = f"{sibling_map[stripped]}{stripped}"
        elif len(stripped) == 10 and stripped[0] in {"6", "7", "8", "9"}:
            # Trunk-0 10-digit numbers on NRI sheets are overwhelmingly Indian parent contacts.
            full_digits = f"91{stripped}"
        else:
            full_digits = f"{default_code}{stripped}"
    elif len(digits) == 11 and digits.startswith("1"):
        full_digits = digits
    elif len(digits) == 12 and any(digits.startswith(p) for p in ("91", "971", "974", "64", "49", "44", "61")):
        full_digits = digits
    elif len(digits) == 11 and any(digits.startswith(p) for p in ("61", "44", "64", "65", "49", "33")):
        full_digits = digits
    elif len(digits) == 10:
        matched_prefix = sibling_map.get(digits)
        if matched_prefix:
            full_digits = f"{matched_prefix}{digits}"
        elif default_code == "1" and _is_impossible_nanp_indian_mobile(digits):
            full_digits = f"91{digits}"
        elif default_code == "44" and digits[0] in {"8", "9"}:
            full_digits = f"91{digits}"
        elif default_code == "61" and digits[0] in {"6", "7", "8", "9"}:
            full_digits = f"91{digits}"
        else:
            full_digits = f"{default_code}{digits}"
    elif len(digits) == 9 and default_code == "61":
        # 9-digit Australian mobile without leading 0
        full_digits = f"61{digits}"
    elif len(digits) == 9 and default_code == "1":
        # Truncated 9-digit contact (invalid NANP length) — return raw digits without fabricating +1
        return digits
    elif len(digits) >= 11:
        full_digits = digits
    else:
        full_digits = f"{default_code}{digits}"

    return format_e164_display(full_digits)


def format_phone_field(
    raw: str | None,
    country: str | None = None,
    sibling_raws: list[str | None] | None = None,
) -> str | None:
    """Normalize and deduplicate one or more phone numbers into comma-separated E.164 display strings."""
    text = _clean_text(raw)
    if not text:
        return None
    sibling_map = extract_explicit_country_code_map(sibling_raws)
    seen_digits: set[str] = set()
    formatted: list[str] = []
    for token in _split_phone_tokens(text):
        normalized = normalize_single_phone(token, country=country, sibling_map=sibling_map)
        if not normalized:
            continue
        compact = re.sub(r"\D", "", normalized)
        if compact in seen_digits:
            continue
        seen_digits.add(compact)
        formatted.append(normalized)
    return ", ".join(formatted) if formatted else None


def format_partner_age_range(prefs: dict[str, Any] | None) -> str | None:
    """Format partner age preferences from preferences JSONB."""
    if not isinstance(prefs, dict):
        return None
    age_range_text = format_list_or_text(prefs.get("age_range"))
    age_min = prefs.get("age_min") if prefs.get("age_min") is not None else prefs.get("min_age")
    age_max = prefs.get("age_max") if prefs.get("age_max") is not None else prefs.get("max_age")

    bounds_text: str | None = None
    if age_min is not None and age_max is not None:
        bounds_text = f"{age_min}-{age_max} yrs"
    elif age_min is not None:
        bounds_text = f"{age_min}+ yrs"
    elif age_max is not None:
        bounds_text = f"Up to {age_max} yrs"

    if age_range_text and bounds_text:
        numeric_span = f"{age_min}-{age_max}" if (age_min is not None and age_max is not None) else ""
        if numeric_span and numeric_span in age_range_text:
            return age_range_text
        return f"{age_range_text} ({bounds_text})"
    return age_range_text or bounds_text


def _add_field(target: list[tuple[str, str]], label: str, value: Any) -> None:
    text = format_list_or_text(value)
    if text:
        target.append((label, text))


def _parse_full_dob_date(dob: str | None) -> date | None:
    text = _clean_text(dob)
    if not text:
        return None
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(text[:10], fmt).date()
        except ValueError:
            continue
    return None


def _to_int_in_range(val: Any, min_val: int, max_val: int) -> int | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        n = int(val)
        return n if min_val <= n <= max_val else None
    except (TypeError, ValueError):
        return None


def compute_member_age(member: dict[str, Any] | None, today: date | None = None) -> int | None:
    """Compute age from full dob if present, else birth_year (+ optional birth_month)."""
    if not isinstance(member, dict):
        return None
    ref = today or datetime.now(timezone.utc).date()

    dob_date = _parse_full_dob_date(member.get("dob"))
    if dob_date is not None:
        age = ref.year - dob_date.year - ((ref.month, ref.day) < (dob_date.month, dob_date.day))
        return age if 15 <= age <= 100 else None

    birth_year = _to_int_in_range(member.get("birth_year"), 1900, 2100)
    if birth_year is None:
        return None
    birth_month = _to_int_in_range(member.get("birth_month"), 1, 12)
    age = ref.year - birth_year
    if birth_month is not None and ref.month < birth_month:
        age -= 1
    return age if 15 <= age <= 100 else None


def format_birth_field(member: dict[str, Any] | None) -> tuple[str, str] | None:
    """Return canonical birth display tuple: Date of Birth > Birth Month & Year > Year of Birth."""
    if not isinstance(member, dict):
        return None
    dob_date = _parse_full_dob_date(member.get("dob"))
    if dob_date is not None:
        return ("Date of Birth", dob_date.strftime("%Y-%m-%d"))

    birth_year = _to_int_in_range(member.get("birth_year"), 1900, 2100)
    if birth_year is None:
        return None
    birth_month = _to_int_in_range(member.get("birth_month"), 1, 12)
    if birth_month is not None:
        return ("Birth Month & Year", f"{MONTH_NAMES[birth_month - 1]} {birth_year}")
    return ("Year of Birth", str(birth_year))


def build_profile_sections(profile: dict[str, Any], age: int | None) -> dict[str, list[tuple[str, str]]]:
    """Return ordered (label, value) pairs grouped by Personal, Career/Lifestyle, and Family/Partner."""
    member = profile.get("member") or {}
    country = _clean_text(profile.get("country")) or _clean_text(member.get("current_country"))
    raw_phone = _clean_text(profile.get("contact_number"))
    raw_whatsapp = _clean_text(profile.get("whatsapp_number"))
    raw_parent = _clean_text(profile.get("parent_contact"))
    sibling_raws = [raw_phone, raw_whatsapp, raw_parent]

    phone_display = format_phone_field(raw_phone, country=country, sibling_raws=sibling_raws)
    whatsapp_display = format_phone_field(raw_whatsapp, country=country, sibling_raws=sibling_raws)
    parent_display = format_phone_field(raw_parent, country=country, sibling_raws=sibling_raws)

    birth_pair = format_birth_field(member)

    personal: list[tuple[str, str]] = []
    _add_field(personal, "Age", f"{age} yrs" if age else None)
    _add_field(personal, "Gender", member.get("gender"))
    if birth_pair:
        _add_field(personal, birth_pair[0], birth_pair[1])
    _add_field(personal, "Marital Status", profile.get("marital_status"))
    _add_field(personal, "Current City", profile.get("current_city"))
    _add_field(personal, "Current State", profile.get("current_state"))
    _add_field(personal, "Current Country", country)
    _add_field(personal, "Birth Country", profile.get("birth_country"))
    _add_field(personal, "Current Passport", profile.get("citizenship"))
    _add_field(personal, "Overseas Visa Status", profile.get("visa_type") or profile.get("visa_status"))
    _add_field(personal, "Phone", phone_display)
    _add_field(personal, "WhatsApp", whatsapp_display)
    if parent_display and parent_display not in {phone_display, whatsapp_display}:
        _add_field(personal, "Parent Contact", parent_display)

    edu_parts = [
        _clean_text(profile.get("education_level") or profile.get("education")),
        _clean_text(profile.get("education_field")),
    ]
    edu_text = " — ".join(p for p in edu_parts if p)

    career_lifestyle: list[tuple[str, str]] = []
    _add_field(career_lifestyle, "Education", edu_text)
    _add_field(career_lifestyle, "Job Title", profile.get("position_title") or profile.get("occupation"))
    _add_field(career_lifestyle, "Company", profile.get("business_name") or profile.get("company"))
    _add_field(career_lifestyle, "Employment Type", profile.get("employment_type"))
    _add_field(career_lifestyle, "Height", f"{profile['height_cm']} cm" if profile.get("height_cm") else None)
    _add_field(career_lifestyle, "Weight", f"{profile['weight_kg']} kg" if profile.get("weight_kg") else None)
    _add_field(career_lifestyle, "Eyes", profile.get("glasses"))
    _add_field(career_lifestyle, "Driving", profile.get("driving"))
    _add_field(career_lifestyle, "Health Disclosures", profile.get("health_disclosure"))
    _add_field(career_lifestyle, "First Language", profile.get("first_language"))
    _add_field(career_lifestyle, "Languages Spoken", format_list_or_text(profile.get("languages_spoken")))
    _add_field(career_lifestyle, "Diet", profile.get("diet"))
    _add_field(career_lifestyle, "Smoking", profile.get("smoking_habits"))
    _add_field(career_lifestyle, "Drinking", profile.get("drinking_habits"))
    _add_field(career_lifestyle, "Ekda", profile.get("ekda"))
    _add_field(career_lifestyle, "Gotra", profile.get("gotra"))
    _add_field(career_lifestyle, "Manglik", profile.get("manglik"))

    prefs = profile.get("preferences") if isinstance(profile.get("preferences"), dict) else {}
    summary_text = _clean_text(profile.get("partner_preferences_summary"))
    other_aspects = _clean_text(prefs.get("other_aspects"))
    if summary_text and other_aspects and summary_text.lower() != other_aspects.lower():
        partner_notes: str | None = f"{summary_text}; {other_aspects}"
    else:
        partner_notes = summary_text or other_aspects

    family_partner: list[tuple[str, str]] = []
    father_text = " - ".join(filter(None, [_clean_text(profile.get("father_name")), _clean_text(profile.get("father_occupation"))]))
    mother_text = " - ".join(filter(None, [_clean_text(profile.get("mother_name")), _clean_text(profile.get("mother_occupation"))]))
    _add_field(family_partner, "Father", father_text)
    _add_field(family_partner, "Mother", mother_text)
    if profile.get("brothers_count") is not None:
        _add_field(family_partner, "Brothers", str(profile["brothers_count"]))
    if profile.get("sisters_count") is not None:
        _add_field(family_partner, "Sisters", str(profile["sisters_count"]))
    _add_field(family_partner, "Partner Gender", format_list_or_text(prefs.get("gender")))
    _add_field(family_partner, "Partner Age Range", format_partner_age_range(prefs))
    _add_field(family_partner, "Partner Citizenship", format_list_or_text(prefs.get("citizenship")))
    _add_field(
        family_partner,
        "Partner Education",
        format_list_or_text(prefs.get("education") or prefs.get("preferred_education")),
    )
    _add_field(family_partner, "Partner Location", format_list_or_text(prefs.get("location")))
    _add_field(family_partner, "Partner Preferences", partner_notes)
    _add_field(family_partner, "About", profile.get("about"))

    return {
        "personal": personal,
        "career_lifestyle": career_lifestyle,
        "family_partner": family_partner,
    }


def profile_is_omitted_from_monthly_pdf(
    profile: dict[str, Any],
    archived_ids: set[str] | None = None,
) -> bool:
    """True when a profile must not appear in a monthly matrimonial PDF.

    Soft-deleted rows, rows with a deletion timestamp, suspended rows, and
    rows whose id was archived are omitted. A hard-deleted row is already
    gone from matrimonial_profiles; the archive id set covers a live row
    that still shares an archived source id.
    """
    if profile.get("is_deleted") or profile.get("deleted_at") or profile.get("suspended"):
        return True
    profile_id = str(profile.get("id") or "").strip()
    if profile_id and archived_ids and profile_id in archived_ids:
        return True
    return False


def active_profiles_for_monthly_pdf(
    profiles: list[dict[str, Any]],
    archived_ids: set[str] | None = None,
) -> list[dict[str, Any]]:
    archived = {str(profile_id) for profile_id in (archived_ids or set()) if str(profile_id).strip()}
    return [profile for profile in profiles if not profile_is_omitted_from_monthly_pdf(profile, archived)]
