"""Compare questions only. Never expose evaluation text to a sample template."""
from collections import Counter, defaultdict
from functools import lru_cache
import json
import math
from pathlib import Path
import unicodedata

from backend.app.engines.rag.hybrid_index import FOCUS

BENCHMARK = Path(__file__).resolve().with_name("soopath_eval_300.json")
MAX_COSINE = 0.85


def cases():
    data = json.loads(BENCHMARK.read_text("utf8"))
    rows = data["cases"]
    if len(rows) != 300 or len({r["case_id"] for r in rows}) != 300 or not all(r["query"].strip() for r in rows):
        raise ValueError("Invalid Eval-300")
    return rows


def normalize(text):
    return "".join(c for c in unicodedata.normalize("NFKC", text).casefold() if c.isalnum())


def grams(text, n):
    return (text[i:i+n] for i in range(len(text)-n+1))


class QuestionGate:
    """Fixed Eval-only IDF, sparse inverted index, no fit on candidate samples."""
    def __init__(self, synonyms):
        questions = [normalize(c["query"]) for c in cases()]
        self.exact = set(questions)
        self.short = tuple(q for q in questions if 0 < len(q) < 13)
        self.forbidden = {g for q in questions for g in grams(q, 13)}
        self.concepts = []
        for key, aliases in {**synonyms, **FOCUS}.items():
            words = {normalize(w) for w in (key, *aliases)}
            self.concepts.append(tuple(w for w in words if len(w) >= 2))
        counts = [self.features(q) for q in questions]
        df = Counter(k for row in counts for k in row)
        self.default_idf = math.log(len(counts)+1) + 1
        self.idf = {k: self.default_idf - math.log(v+1) for k, v in df.items()}
        self.postings = defaultdict(list)
        for i, row in enumerate(counts):
            for term, value in self.unit(row):
                self.postings[term].append((i, value))

    def features(self, q):
        counts = Counter(g for n in (2, 3, 4) for g in grams(q, n))
        for i, words in enumerate(self.concepts):
            if any(w in q for w in words):
                counts[i] = 2
        return counts

    def unit(self, counts):
        weights = {k: v*self.idf.get(k, self.default_idf) for k, v in counts.items()}
        norm = math.sqrt(sum(v*v for v in weights.values())) or 1
        return ((k, v/norm) for k, v in weights.items())

    def matches(self, q):
        return (q in self.exact or any(short in q for short in self.short)
                or any(g in self.forbidden for g in grams(q, 13)))

    def overlaps(self, text):
        return self.matches(normalize(text))

    @lru_cache(maxsize=12000)
    def score(self, text):
        q = normalize(text)
        scores = defaultdict(float)
        for k, value in self.unit(self.features(q)):
            for i, weight in self.postings.get(k, ()):
                scores[i] += value * weight
        return self.matches(q), max(scores.values(), default=0.0)

    def accepts(self, text):
        overlap, cosine = self.score(text)
        return bool(normalize(text)) and not overlap and cosine < MAX_COSINE
