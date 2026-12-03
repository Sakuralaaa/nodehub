"""Region detection for node naming and per-region proxy groups."""
from __future__ import annotations

REGIONS: dict[str, tuple[str, str, tuple[str, ...]]] = {
    # code: (flag, zh name, keywords)
    "HK": ("🇭🇰", "香港", ("香港", "hong kong", "hongkong", "hk")),
    "TW": ("🇹🇼", "台湾", ("台湾", "taiwan", "tw")),
    "JP": ("🇯🇵", "日本", ("日本", "japan", "tokyo", "osaka", "jp")),
    "SG": ("🇸🇬", "新加坡", ("新加坡", "singapore", "sg")),
    "US": ("🇺🇸", "美国", ("美国", "united states", "los angeles", "洛杉矶", "san jose", "seattle", "usa", "us", "la")),
    "KR": ("🇰🇷", "韩国", ("韩国", "korea", "seoul", "kr")),
    "GB": ("🇬🇧", "英国", ("英国", "london", "uk", "gb")),
    "DE": ("🇩🇪", "德国", ("德国", "frankfurt", "germany", "de")),
    "NL": ("🇳🇱", "荷兰", ("荷兰", "amsterdam", "nl")),
    "CA": ("🇨🇦", "加拿大", ("加拿大", "canada", "ca")),
    "AU": ("🇦🇺", "澳洲", ("澳洲", "澳大利亚", "sydney", "au")),
}


def flag(code: str) -> str:
    return REGIONS.get((code or "").upper(), ("🌐", "", ()))[0]


def region_name(code: str) -> str:
    return REGIONS.get((code or "").upper(), ("", code or "其他", ()))[1] or "其他"


def guess_region(text: str) -> str:
    import re

    t = (text or "").lower()
    for code, (_f, zh, kws) in REGIONS.items():
        for kw in kws:
            if len(kw) <= 3 and kw.isascii():
                if re.search(rf"(?<![a-z]){re.escape(kw)}(?![a-z])", t):
                    return code
            elif kw in t:
                return code
    for code, (f, _zh, _k) in REGIONS.items():
        if f in (text or ""):
            return code
    return ""
