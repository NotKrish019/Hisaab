"""OCR engine wrapper. PaddleOCR (PP-OCRv6) models run on ONNX Runtime via RapidOCR:
open source (Apache-2.0), fully on our own server, no external AI API."""

from __future__ import annotations

import os
from typing import Any, Protocol, cast

import numpy as np

from app.layout import OcrLine, Point


class OcrEngine(Protocol):
    """Detects and recognises text lines in an image."""

    def __call__(self, image: np.ndarray) -> list[OcrLine]:
        """Returns the text lines found in a BGR image."""


class RapidOcrEngine:
    """Loads the models once and reuses them for every request."""

    def __init__(self, threads: int | None = None) -> None:
        from rapidocr import RapidOCR  # imported lazily so tests never load models

        threads = threads or min(8, os.cpu_count() or 2)
        self._engine = RapidOCR(
            params={
                "Global.use_cls": False,  # bills are photographed upright; skipping saves time
                "Global.log_level": "warning",
                "EngineConfig.onnxruntime.intra_op_num_threads": threads,
                "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            }
        )

    def detect(self, image: np.ndarray) -> list:
        """Text box corners only (no reading): a fraction of a full pass.
        Used to tell whether the page was photographed sideways."""
        result = self._engine(image, use_det=True, use_cls=False, use_rec=False)
        boxes = getattr(result, "boxes", None)
        return [] if boxes is None else [tuple((float(x), float(y)) for x, y in box) for box in boxes]

    def __call__(self, image: np.ndarray) -> list[OcrLine]:
        """Runs detection and recognition; returns lines with their boxes and scores."""
        # Explicit flags: RapidOCR remembers the last call's, so a detect() would leak into this one.
        result: Any = self._engine(image, use_det=True, use_cls=False, use_rec=True)  # RapidOCR returns a union
        if result.boxes is None or result.txts is None:
            return []
        return [
            OcrLine(
                text=str(text),
                score=float(score),
                quad=cast("tuple[Point, Point, Point, Point]", tuple((float(x), float(y)) for x, y in box)),
            )
            for box, text, score in zip(result.boxes, result.txts, result.scores, strict=False)
        ]
