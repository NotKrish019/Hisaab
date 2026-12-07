"""Heavy models (speech, text-to-speech) that load after start-up instead of before it.

Serverless cold starts are what a first-time visitor feels. Loading these models only
when needed, or in the background right after start-up, lets the page and bill scanning
answer straight away. A request that needs a model still waits until it is ready.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable, Iterable
from typing import Any

logger = logging.getLogger("hisaab")


class LazyModel:
    """Builds a model on first use and shares it afterwards. Attribute access reaches the model."""

    def __init__(self, name: str, factory: Callable[[], Any]) -> None:
        self._name = name
        self._factory = factory
        self._model: Any = None
        self._lock = threading.Lock()

    def load(self) -> Any:
        """Returns the model, loading it on first use (thread-safe)."""
        with self._lock:
            if self._model is None:
                self._model = self._factory()
                logger.info("%s model loaded", self._name)
            return self._model

    def __getattr__(self, attribute: str) -> Any:
        if attribute.startswith("_"):  # never forward private names (copy, pickle, our own fields)
            raise AttributeError(attribute)
        return getattr(self.load(), attribute)


def warm_up_in_order(models: Iterable[LazyModel]) -> threading.Thread:
    """Loads the models one after another in the background so they do not fight for the CPU."""

    def run() -> None:
        for model in models:
            try:
                model.load()
            except Exception:  # a failed load is retried on the first real request
                logger.exception("%s model failed to load; it will be retried when first used", model._name)

    thread = threading.Thread(target=run, name="model-warm-up", daemon=True)
    thread.start()
    return thread
