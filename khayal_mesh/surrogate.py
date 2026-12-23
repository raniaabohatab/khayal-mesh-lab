"""Surrogate models: predict a design's mesh properties from its parameters.

Generating and measuring a mesh takes a few hundred milliseconds; a trained model
answers in microseconds, which makes it practical to search tens of thousands of
candidate designs for one that hits a target (inverse design), then confirm the
winners by generating their real meshes.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.model_selection import KFold, cross_validate
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from .dataset import KINDS, THETA_RANGE

RAW = ["spacing", "strokePct", "theta", "beadPct", "rotation"]
# Physically motivated features: the bar width in mm, and how many pattern repeats fit per unit area.
DERIVED = ["stroke_mm", "repeats_per_cm2"]
NUMERIC = RAW + DERIVED
CATEGORICAL = ["kind"]
FEATURES = CATEGORICAL + NUMERIC


def add_features(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["stroke_mm"] = df["spacing"] * df["strokePct"] / 100.0
    df["repeats_per_cm2"] = 100.0 / df["spacing"] ** 2
    return df
TARGETS = {
    "mass_sterling_silver_g": "silver mass (g)",
    "thick_min_mm": "thinnest wall (mm)",
    "openings": "openings",
    "open_area": "open area (fraction)",
}


def make_models(seed: int = 0) -> dict:
    return make_models_for(FEATURES, seed)


def make_models_for(features: list[str], seed: int = 0) -> dict:
    """Same model families on a chosen feature list (used to measure what the derived features add)."""
    numeric = [f for f in features if f not in CATEGORICAL]
    pre_linear = ColumnTransformer([("kind", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL),
                                    ("num", StandardScaler(), numeric)])
    pre_tree = ColumnTransformer([("kind", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL),
                                  ("num", "passthrough", numeric)])
    return {
        "ridge": Pipeline([("pre", pre_linear), ("m", Ridge(alpha=1.0))]),
        "random_forest": Pipeline([("pre", pre_tree), ("m", RandomForestRegressor(
            n_estimators=400, min_samples_leaf=2, random_state=seed, n_jobs=-1))]),
        "gradient_boosting": Pipeline([("pre", pre_tree), ("m", HistGradientBoostingRegressor(
            max_iter=600, learning_rate=0.05, random_state=seed))]),
    }


def cross_validate_all(df: pd.DataFrame, seed: int = 0) -> pd.DataFrame:
    """5-fold CV for every target x model, with raw parameters only and with derived features."""
    rows = []
    cv = KFold(n_splits=5, shuffle=True, random_state=seed)
    for feature_set, feats in (("raw", CATEGORICAL + RAW), ("raw+derived", FEATURES)):
        for target in TARGETS:
            for name, model in make_models_for(feats, seed).items():
                s = cross_validate(model, df[feats], df[target], cv=cv,
                                   scoring=("r2", "neg_mean_absolute_error"))
                rows.append({"features": feature_set, "target": target, "model": name,
                             "cv_r2": s["test_r2"].mean(), "cv_r2_std": s["test_r2"].std(),
                             "cv_mae": -s["test_neg_mean_absolute_error"].mean()})
    return pd.DataFrame(rows)


def sample_candidates(n: int, seed: int = 1, spacing=(5.0, 10.0), stroke=(6.0, 20.0),
                      min_bar: float = 0.5) -> pd.DataFrame:
    """Random designs over the same space as the training set, with Khayal's stroke floor applied."""
    rng = np.random.default_rng(seed)
    kind = rng.choice(KINDS, n)
    lo = np.array([THETA_RANGE[k][0] for k in kind])
    hi = np.array([THETA_RANGE[k][1] for k in kind])
    sp = rng.uniform(*spacing, n).round(2)
    st = rng.uniform(*stroke, n).round(1)
    floor = np.ceil(min_bar * 112 / sp)  # same rule as Khayal's fitTo
    return add_features(pd.DataFrame({
        "kind": kind, "spacing": sp, "strokePct": np.minimum(35, np.maximum(st, floor)),
        "theta": (lo + rng.uniform(0, 1, n) * (hi - lo)).round(1),
        "beadPct": rng.uniform(40, 80, n).round(1), "rotation": rng.uniform(0, 45, n).round(1),
    }))


def mape(y, yhat) -> float:
    y, yhat = np.asarray(y, float), np.asarray(yhat, float)
    return float(np.mean(np.abs(yhat - y) / np.maximum(np.abs(y), 1e-9)) * 100)


def rmse(y, yhat) -> float:
    return math.sqrt(float(np.mean((np.asarray(y) - np.asarray(yhat)) ** 2)))
