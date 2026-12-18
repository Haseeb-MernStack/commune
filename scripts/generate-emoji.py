#!/usr/bin/env python3
"""Builds apps/web/src/data/emoji.json for the emoji picker.

The emoji are listed by hand below, grouped by category. Names come from the Unicode Character
Database that ships with Python (`unicodedata`, covered by the Unicode License, which allows use and
redistribution), so no third party package or network access is needed. A few names that the
database words badly (for example "heavy black heart") are replaced in NAME_FIXES.

To add an emoji: add it to the right string, run `python3 scripts/generate-emoji.py`, commit the
JSON. Single code point emoji (with an optional variation selector) are supported; sequences made
of several emoji (skin tones, flags, families) are left for a later change.
"""
import json
import pathlib
import unicodedata

CATEGORIES = [
    ("smileys", "Smileys", "😀😃😄😁😆😅😂🤣🙂🙃😉😊😇🥰😍🤩😘😗😚😙😋😛😜🤪😝🤑🤗🤭🤫🤔🤐🤨😐😑😶😏😒🙄😬😮😌😔😪🤤😴😷🤒🤕🤢🤮🤧🥵🥶🥴😵🤯🤠🥳😎🤓🧐😕😟🙁☹😮😲😳🥺😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀☠💩🤡👻👽🤖"),
    ("people", "People", "👋🤚🖐✋🖖👌🤌🤏✌🤞🤟🤘🤙👈👉👆👇☝👍👎✊👊🤛🤜👏🙌👐🤲🤝🙏✍💅🤳💪🧠👀👁👅👄👶🧒👦👧🧑👨👩🧓👴👵"),
    ("nature", "Nature", "🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯🦁🐮🐷🐸🐵🙈🙉🙊🐔🐧🐦🐤🦆🦅🦉🦇🐺🐗🐴🦄🐝🐛🦋🐌🐞🐜🐢🐍🦎🐙🦑🦀🐠🐟🐬🐳🦈🌵🎄🌲🌳🌴🌱🌿🍀🍁🍂🍃🌷🌹🥀🌺🌸🌼🌻🌞🌝🌙⭐🌟✨⚡🔥🌈☀⛅☁🌧⛈❄☃🌊💧"),
    ("food", "Food", "🍏🍎🍐🍊🍋🍌🍉🍇🍓🍒🍑🥭🍍🥥🥝🍅🥑🥦🥕🌽🌶🥔🍞🥐🥨🧀🥚🍳🥞🥓🥩🍗🍖🌭🍔🍟🍕🥪🌮🌯🥗🍝🍜🍲🍛🍣🍱🥟🍤🍙🍚🍦🍩🍪🎂🍰🧁🍫🍬🍭🍿☕🍵🍺🍻🥂🍷🍸🍹🥤"),
    ("activities", "Activities", "⚽🏀🏈⚾🎾🏐🏉🎱🏓🏸🥊🥋⛳🏹🎣🎽🛹🎿🏂🏆🥇🥈🥉🏅🎖🎪🎭🎨🎬🎤🎧🎼🎹🥁🎷🎺🎸🎻🎲🎯🎳🎮🎰🧩"),
    ("travel", "Travel", "🚗🚕🚙🚌🚎🏎🚓🚑🚒🚚🚜🛵🏍🚲🛴🚂🚆🚇🚀🛸✈🚁⛵🚤🚢⚓🗺🗽🗼🏰🏯🎡🎢⛲🏖🏝🏔⛰🌋🏠🏡🏢🏥🏫⛪🕌🏪"),
    ("objects", "Objects", "⌚📱💻⌨🖥🖨🖱💽💾📷📸📹🎥📞☎📺📻⏰⌛⏳🔋🔌💡🔦🕯💸💵💴💶💷💰💳💎🔧🔨⚙🔩🔫💣🔪🛡🔮📿💈🔭🔬💊💉🌡🧹🧺🔑🗝🚪🛏🛒🎁🎈🎉🎊📦✉📧📝📁📅📌📎✂🔒🔓🔔"),
    ("symbols", "Symbols", "❤🧡💛💚💙💜🖤🤍🤎💔❣💕💞💓💗💖💘💝💯💢💥💫💦💨💤✅❌❓❗⭕➕➖✔✖♻⚠🚫🔞🆗🆒🆕🆓🔴🟠🟡🟢🔵🟣⚫⚪🔺🔻➡⬅⬆⬇↩🔁🔀🎵🎶©®™"),
]

NAME_FIXES = {
    "heavy black heart": "red heart",
    "white smiling face": "smiling face",
    "white frowning face": "frowning face",
    "black sun with rays": "sun",
    "black telephone": "telephone",
    "black scissors": "scissors",
    "white heavy check mark": "check mark button",
    "heavy check mark": "check mark",
    "heavy multiplication x": "multiplication sign",
    "heavy plus sign": "plus",
    "heavy minus sign": "minus",
    "heavy large circle": "red circle outline",
    "heavy heart exclamation mark ornament": "heart exclamation",
    "black universal recycling symbol": "recycling symbol",
    "black rightwards arrow": "right arrow",
    "leftwards black arrow": "left arrow",
    "upwards black arrow": "up arrow",
    "downwards black arrow": "down arrow",
    "leftwards arrow with hook": "return arrow",
    "black right-pointing triangle": "play",
    "white up pointing index": "index pointing up",
    "victory hand": "victory hand",
    "raised hand": "raised hand",
    "writing hand": "writing hand",
    "snowman without snow": "snowman",
    "black nib": "pen nib",
    "personal computer": "computer",
    "thermometer": "thermometer",
    "hot beverage": "hot drink",
    "balloon": "balloon",
    "mobile phone": "phone",
    "wrench": "wrench",
    "gear": "gear",
    "umbrella": "umbrella",
    "airplane": "airplane",
    "watch": "watch",
    "keyboard": "keyboard",
    "envelope": "envelope",
    "copyright sign": "copyright",
    "registered sign": "registered",
    "trade mark sign": "trade mark",
    "large red circle": "red circle",
    "large orange circle": "orange circle",
    "large yellow circle": "yellow circle",
    "large green circle": "green circle",
    "large blue circle": "blue circle",
    "large purple circle": "purple circle",
    "medium black circle": "black circle",
    "medium white circle": "white circle",
    "squared ok": "OK button",
    "squared cool": "cool button",
    "squared new": "new button",
    "squared free": "free button",
    "no one under eighteen symbol": "no one under eighteen",
    "white left pointing backhand index": "pointing left",
    "white right pointing backhand index": "pointing right",
    "white up pointing backhand index": "pointing up",
    "white down pointing backhand index": "pointing down",
    "white medium star": "star",
    "black question mark ornament": "question mark",
    "heavy exclamation mark symbol": "exclamation mark",
    "waving hand sign": "waving hand",
}

out = {"categories": []}
seen = set()
for cid, label, chars in CATEGORIES:
    items = []
    # Walk the string by code point; a variation selector belongs to the emoji before it.
    for ch in chars:
        if ch == "\ufe0f" or ch in seen:
            continue
        seen.add(ch)
        try:
            raw = unicodedata.name(ch).lower()
        except ValueError:
            raise SystemExit(f"No name for U+{ord(ch):04X}; remove it or update Python")
        name = NAME_FIXES.get(raw, raw)
        for suffix in (" sign", " symbol"):
            if name.endswith(suffix) and raw not in NAME_FIXES:
                name = name[: -len(suffix)]
        # Characters that default to text need the emoji variation selector to look like emoji.
        text_default = ord(ch) < 0x1F000 and ch not in "⚽⚾⛳⛪⛲⛵⛅⭐⚡✅❌❓❗⭕⌚⌛⏰⏳☕✨⛔⚓⚫⚪⏩☔⛄🀄♈"
        glyph = ch + "\ufe0f" if text_default else ch
        words = sorted(set(name.replace("-", " ").split()) - {"face", "with", "and", "of", "the"})
        items.append({"e": glyph, "n": name, "k": " ".join(words)})
    out["categories"].append({"id": cid, "label": label, "emoji": items})

target = pathlib.Path(__file__).resolve().parent.parent / "apps/web/src/data/emoji.json"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
total = sum(len(c["emoji"]) for c in out["categories"])
print(f"{total} emoji, {target.stat().st_size} bytes -> {target}")
