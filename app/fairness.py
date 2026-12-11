"""서버 측 공정 난수 생성기 및 Provably Fair 시드 해시 무결성 검증 엔진 (MODULE 5)."""
from __future__ import annotations

import hashlib
import hmac
import random
import secrets
from typing import Any, Dict, List, Sequence, TypeVar

T = TypeVar("T")


def generate_seed_pair() -> Dict[str, str]:
    """
    게임 시작 시 서버가 암호학적 난수 시드를 생성하고,
    시작 전에는 seed_hash(SHA-256)만 공개하여 사후 조작을 불가능하게 만든다.
    게임 종료 후 raw_seed를 공개하면 누구나 SHA-256(raw_seed) == seed_hash를 검증할 수 있다.
    """
    raw_seed = secrets.token_hex(32)
    seed_hash = hashlib.sha256(raw_seed.encode("utf-8")).hexdigest()
    return {"raw_seed": raw_seed, "seed_hash": seed_hash}


def verify_seed(raw_seed: str, seed_hash: str) -> bool:
    if not raw_seed or not seed_hash:
        return False
    calc = hashlib.sha256(raw_seed.encode("utf-8")).hexdigest()
    return hmac.compare_digest(calc, seed_hash)


def seeded_rng(raw_seed: str, salt: str = "") -> random.Random:
    digest = hashlib.sha256(f"{raw_seed}:{salt}".encode("utf-8")).digest()
    return random.Random(int.from_bytes(digest, "big"))


def fair_shuffle(items: Sequence[T], raw_seed: str, salt: str = "") -> List[T]:
    arr = list(items)
    rng = seeded_rng(raw_seed, salt)
    rng.shuffle(arr)
    return arr


def fair_sample_unique(items: Sequence[T], k: int, raw_seed: str, salt: str = "") -> List[T]:
    arr = list(items)
    k = max(0, min(len(arr), int(k)))
    rng = seeded_rng(raw_seed, salt)
    return rng.sample(arr, k)


def fair_choice(items: Sequence[T], raw_seed: str, salt: str = "") -> T:
    rng = seeded_rng(raw_seed, salt)
    return rng.choice(list(items))


def fair_uniform(low: float, high: float, raw_seed: str, salt: str = "") -> float:
    rng = seeded_rng(raw_seed, salt)
    return rng.uniform(low, high)
