"""Shared helpers: find localization keys in the Swift sources."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAMESPACES = ('app', 'auth', 'nav', 'shell', 'features', 'tools', 'dashboard', 'common', 'errors', 'pages', 'jobSearch', 'shared', 'formOptions')
LITERAL = re.compile(r'"((?:%s)\.(?:[^"\\]|\\\([^)]*\))*)"' % '|'.join(NAMESPACES))
INTERP = re.compile(r'\\\(([^)]*)\)')
# Keys built at runtime (`LocalizedStringKey("prefix." + value)`) are listed here by prefix.
DYNAMIC = {
    'dashboard.journey.': ['selfMapping', 'salary', 'brandBoost', 'cvRoast', 'resumeBuilder', 'coverLetter', 'firstApplication', 'mockInterview', 'resources'],
    'tools.jobTracker.tabs.': ['saved', 'preparing', 'applied', 'interviewing', 'offer', 'rejected', 'closed'],
    'tools.jobTracker.status.': ['saved', 'preparing', 'applied', 'interviewing', 'offer', 'rejected', 'closed'],
}


def normalize(key: str) -> str:
    """Every format specifier becomes `%`, so `%@`, `%lld` and `\\(x)` compare equal."""
    key = INTERP.sub('%', key)
    return re.sub(r'%(?:lld|ld|d|@|lf|f)', '%', key)


def swift_keys() -> set:
    keys = set()
    for path in (ROOT / 'TopTech').rglob('*.swift'):
        for match in LITERAL.finditer(path.read_text()):
            literal = match.group(1)
            if literal in DYNAMIC:  # LocalizedStringKey("prefix." + value)
                keys.update(literal + suffix for suffix in DYNAMIC[literal])
                continue
            if INTERP.search(literal) and literal.split('\\(')[0] in DYNAMIC:
                prefix = literal.split('\\(')[0]
                keys.update(prefix + suffix for suffix in DYNAMIC[prefix])
                continue
            keys.add(normalize(literal))
    return keys
