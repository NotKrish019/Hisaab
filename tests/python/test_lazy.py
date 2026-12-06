import threading
import time

import numpy as np
import pytest

from app import pipeline
from app.lazy import LazyModel, warm_up_in_order


class Model:
    greeting = "hello"

    def transcribe(self, text):
        return text.upper()


def test_model_is_built_once_on_first_use_and_reached_through_the_wrapper():
    built = []

    def factory():
        built.append(1)
        return Model()

    lazy = LazyModel("Speech", factory)
    assert built == []  # nothing is built until needed
    assert lazy.transcribe("abc") == "ABC"
    assert lazy.greeting == "hello"
    assert built == [1]


def test_concurrent_first_requests_share_one_load():
    built = []

    def factory():
        built.append(1)
        time.sleep(0.05)
        return Model()

    lazy = LazyModel("Speech", factory)
    threads = [threading.Thread(target=lazy.load) for _ in range(5)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert built == [1]


def test_private_names_are_not_forwarded():
    lazy = LazyModel("Speech", Model)
    with pytest.raises(AttributeError):
        lazy._missing  # noqa: B018


def test_warm_up_loads_in_order_and_survives_a_failing_model():
    order = []

    def broken():
        order.append("broken")
        raise RuntimeError("download failed")

    def fine():
        order.append("fine")
        return Model()

    models = [LazyModel("A", broken), LazyModel("B", fine)]
    warm_up_in_order(models).join(timeout=5)
    assert order == ["broken", "fine"]
    # the failed model is retried (and fails again) when a request needs it
    with pytest.raises(RuntimeError):
        models[0].load()
    assert models[1].load().greeting == "hello"


def test_orientation_check_uses_a_smaller_picture_but_leaves_small_ones_alone():
    big = np.zeros((2000, 1500, 3), np.uint8)
    small = np.zeros((600, 400, 3), np.uint8)
    assert max(pipeline._for_orientation_check(big).shape[:2]) == pipeline.ORIENTATION_SIDE
    assert pipeline._for_orientation_check(small) is small
