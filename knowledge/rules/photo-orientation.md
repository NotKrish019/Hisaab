---
type: Rule
title: Photo orientation
description: Bills are often photographed sideways or upside down; the page is turned upright before reading.
tags: [bill, ocr, photo]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/pipeline.py
x-hisaab-tested-by: [tests/python/test_verify_pipeline.py]
sources:
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rule

1. A quick detection-only pass finds the text boxes without reading them.
2. If most boxes are much taller than they are wide, the lines of text run up and down the
   image: the bill was held in landscape.[^sample] The page is rotated 90° each way and the turn
   the OCR reads most confidently is kept.
3. If an upright page reads with low confidence, it is tried turned 180° (upside down).

A sideways photo read without this step produces scrambled rows; with it, the sample invoice is
read with every field correct.

[^sample]: Sample Cosmetics Wholesale invoice (Marg ERP)
