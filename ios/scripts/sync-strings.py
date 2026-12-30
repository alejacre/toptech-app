#!/usr/bin/env python3
"""Build or check the String Catalogs (es source, en, fr, it).

    scripts/sync-strings.py --web ../app/messages   # rebuild from the web wording
    scripts/sync-strings.py --check                 # CI: every key in the code is translated

Keys are the web's message paths (`auth.login.title`), so a text that exists on the
web is copied from app/messages/<lang>.json. Text only the app has lives in
Localization/app-strings.json under `app.*` keys. Strings with ICU placeholders (web or
app) need their Swift argument order in Localization/formats.json.
"""
import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import strings_keys  # noqa: E402

ROOT = strings_keys.ROOT
LANGS = ('es', 'en', 'fr', 'it')
CATALOG = ROOT / 'TopTech/Resources/Localizable.xcstrings'
INFOPLIST_CATALOG = ROOT / 'TopTech/Resources/InfoPlist.xcstrings'
PLURAL = re.compile(r'\{(\w+),\s*plural,\s*((?:[^{}]|\{[^{}]*\})*)\}', re.S)
PLURAL_CASE = re.compile(r'(=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}')


def load_json(path):
    return json.loads(Path(path).read_text())


def lookup(messages, key):
    node = messages
    for part in key.split('.'):
        if not isinstance(node, dict) or part not in node:
            return None
        node = node[part]
    return node if isinstance(node, str) else None


def unit(value):
    return {'stringUnit': {'state': 'translated', 'value': value}}


def to_printf(text, args):
    """`{name}` placeholders to printf specifiers, positional when there are several."""
    for index, (name, spec) in enumerate(args, start=1):
        token = f'%{index}${spec}' if len(args) > 1 else f'%{spec}'
        text = text.replace('{' + name + '}', token)
    if re.search(r'\{\w+\}', text):
        raise ValueError(f'unmapped placeholder in {text!r}')
    return text.replace('%%', '%')


def localization(text, args):
    """A plain string, or plural variations when the text has one ICU plural
    (alone or inside a sentence: `Quedan {minutes, plural, ...}`)."""
    match = PLURAL.search(text)
    if match and len(args) == 1:
        name, body = match.groups()
        prefix, suffix = text[:match.start()], text[match.end():]
        cases = {}
        for selector, value in PLURAL_CASE.findall(body):
            category = {'=0': 'zero', '=1': 'one'}.get(selector, selector)
            cases[category] = unit(to_printf(prefix + value.replace('#', '{' + name + '}') + suffix, args))
        if 'other' not in cases:
            raise ValueError(f'plural without other: {text!r}')
        return {'variations': {'plural': cases}}
    return unit(to_printf(text, args))


def swift_key(base, args):
    return base + ''.join(f' %{spec}' for _, spec in args)


def build(web_dir):
    web = {lang: load_json(Path(web_dir) / f'{lang}.json') for lang in LANGS}
    app_strings = load_json(ROOT / 'Localization/app-strings.json')
    formats = {k: v for k, v in load_json(ROOT / 'Localization/formats.json').items() if not k.startswith('_')}
    strings, missing = {}, []
    for key in sorted(strings_keys.swift_keys()):
        base = key.split(' ')[0]
        args = formats.get(base, [])
        if base in app_strings:
            entry = app_strings[base]
            strings[swift_key(base, args)] = {
                'extractionState': 'manual',
                'localizations': {lang: localization(entry[lang], args) if args else unit(entry[lang]) for lang in LANGS},
            }
            continue
        if key.count('%') != len(args):
            missing.append(f'{key}: add its arguments to Localization/formats.json')
            continue
        texts = {lang: lookup(web[lang], base) for lang in LANGS}
        if None in texts.values():
            missing.append(f'{key}: not in app/messages for {[l for l, t in texts.items() if t is None]}; add it to app-strings.json')
            continue
        strings[swift_key(base, args)] = {
            'extractionState': 'manual',
            'localizations': {lang: localization(texts[lang], args) for lang in LANGS},
        }
    if missing:
        sys.exit('Missing strings:\n  ' + '\n  '.join(missing))
    write(CATALOG, strings)
    plist = load_json(ROOT / 'Localization/infoplist-strings.json')
    write(INFOPLIST_CATALOG, {
        key: {'extractionState': 'manual', 'localizations': {lang: unit(values[lang]) for lang in LANGS}}
        for key, values in sorted(plist.items())
    })
    print(f'Wrote {len(strings)} strings to {CATALOG.relative_to(ROOT)}')


def write(path, strings):
    catalog = {'sourceLanguage': 'es', 'strings': strings, 'version': '1.0'}
    path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2, sort_keys=True) + '\n')


def check():
    catalog = load_json(CATALOG)['strings']
    by_normalized = {strings_keys.normalize(key): value for key, value in catalog.items()}
    problems = []
    for key in sorted(strings_keys.swift_keys()):
        entry = by_normalized.get(key)
        if entry is None:
            problems.append(f'{key}: not in Localizable.xcstrings (run scripts/sync-strings.py --web ../app/messages)')
            continue
        absent = [lang for lang in LANGS if lang not in entry.get('localizations', {})]
        if absent:
            problems.append(f'{key}: no {absent}')
    if problems:
        sys.exit('String catalog problems:\n  ' + '\n  '.join(problems))
    print(f'{len(catalog)} strings, all keys used in the code translated to {", ".join(LANGS)}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--web', help='app/messages directory of the web app')
    parser.add_argument('--check', action='store_true')
    options = parser.parse_args()
    if options.check:
        check()
    elif options.web:
        build(options.web)
    else:
        parser.error('pass --web <dir> or --check')
