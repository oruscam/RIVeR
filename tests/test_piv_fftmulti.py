"""Tests for the FFT multi-pass PIV (river/core/piv_fftmulti.py).

Dim images are what "Remove background" produces: most pixels end up at zero and
the rest are faint, so the correlation values are small.
"""
import cv2
import numpy as np
import pytest

from river.core.piv_fftmulti import normalize_correlation, piv_fftmulti, subpixgauss

IMAGE_SHAPE = (192, 320)
SHIFT_X = 3
SHIFT_Y = 2


def _dim_speckle_image() -> np.ndarray:
	rng = np.random.default_rng(0)
	speckles = (rng.random(IMAGE_SHAPE) > 0.95).astype(np.float32) * 60
	return cv2.GaussianBlur(speckles, (5, 5), 1).astype(np.uint8)


def _run_piv(image_1: np.ndarray, image_2: np.ndarray, mask_auto: bool = True) -> tuple:
	height, width = image_1.shape
	return piv_fftmulti(
		image_1,
		image_2,
		mask=np.ones_like(image_1),
		bbox=[0, 0, width, height],
		interrogation_area_1=64,
		interrogation_area_2=32,
		mask_auto=mask_auto,
		standard_filter=False,
		median_test_filter=False,
	)


@pytest.mark.parametrize("correlation_range", [1e1, 1e3, 1e5, 1e9])
def test_normalize_correlation_puts_every_window_peak_at_255(correlation_range):
	correlation = np.random.default_rng(0).random((32, 32, 200)) * correlation_range

	normalized = normalize_correlation(correlation)

	assert np.all(normalized.max(axis=(0, 1)) == 255)


def test_normalize_correlation_keeps_a_flat_window_at_zero():
	correlation = np.full((32, 32, 2), 7.0)

	normalized = normalize_correlation(correlation)

	assert np.all(normalized == 0)


def test_piv_recovers_displacement_in_dim_images():
	image_1 = _dim_speckle_image()
	image_2 = np.roll(image_1, (SHIFT_Y, SHIFT_X), axis=(0, 1))

	_, _, utable, vtable, _, _ = _run_piv(image_1, image_2)

	assert np.median(utable) == pytest.approx(SHIFT_X, abs=0.2)
	assert np.median(vtable) == pytest.approx(SHIFT_Y, abs=0.2)


@pytest.mark.filterwarnings("ignore::RuntimeWarning")
def test_piv_does_not_fail_when_no_window_has_a_peak():
	blank = np.zeros(IMAGE_SHAPE, dtype=np.uint8)

	_, _, utable, vtable, _, _ = _run_piv(blank, blank)

	assert np.all(utable == 0)
	assert np.all(vtable == 0)


def test_subpixgauss_keeps_each_vector_at_its_own_window():
	half_ia, subpixoffset = 16, 1
	correlation = np.zeros((32, 32, 3))
	# 1-based peak positions of windows 2 and 3; window 1 has no peak.
	x1, y1, z1 = np.array([20, 12]), np.array([18, 25]), np.array([2, 3])
	for x, y, z in zip(x1 - 1, y1 - 1, z1 - 1):
		correlation[y - 1 : y + 2, x - 1 : x + 2, z] = 100
		correlation[y, x, z] = 255

	vector = subpixgauss(correlation, half_ia, x1, y1, z1, subpixoffset)

	expected = [[0, 0], [20 - 17, 18 - 17], [12 - 17, 25 - 17]]
	np.testing.assert_allclose(vector, expected)


@pytest.mark.filterwarnings("ignore::RuntimeWarning")
def test_piv_keeps_displacement_in_place_next_to_a_blank_area():
	image_1 = _dim_speckle_image()
	image_2 = np.roll(image_1, (SHIFT_Y, SHIFT_X), axis=(0, 1))
	image_1[:, :128] = 0
	image_2[:, :128] = 0

	xtable, _, utable, vtable, _, _ = _run_piv(image_1, image_2)

	textured = xtable > 200
	np.testing.assert_allclose(utable[textured], SHIFT_X, atol=0.3)
	np.testing.assert_allclose(vtable[textured], SHIFT_Y, atol=0.3)


def _soft_texture_pair(shift: float, contrast: float) -> tuple:
	"""Soft, low-contrast texture on a grey background, moved by a known sub-pixel distance."""
	rng = np.random.default_rng(1)
	height, width = IMAGE_SHAPE
	fy, fx = np.fft.fftfreq(height)[:, None], np.fft.rfftfreq(width)[None]
	spectrum = np.fft.rfft2(rng.standard_normal(IMAGE_SHAPE)) * np.exp(-2 * (np.pi * 2) ** 2 * (fx ** 2 + fy ** 2))
	still = np.fft.irfft2(spectrum, IMAGE_SHAPE)
	moved = np.fft.irfft2(spectrum * np.exp(-2j * np.pi * fx * shift), IMAGE_SHAPE)
	return tuple(
		np.clip(120 + image / still.std() * contrast + 1.5 * rng.standard_normal(IMAGE_SHAPE), 0, 255).astype(np.uint8)
		for image in (still, moved)
	)


@pytest.mark.parametrize("mask_auto", [True, False])
@pytest.mark.parametrize("shift", [2.3, 3.3, 4.7, 5.4])
def test_piv_does_not_round_the_displacement(shift, mask_auto):
	_, _, utable, _, _, _ = _run_piv(*_soft_texture_pair(shift, contrast=12), mask_auto=mask_auto)

	assert np.median(utable) == pytest.approx(shift, abs=0.1)


@pytest.mark.parametrize("shift", [-1.0, -0.3, 0.1, 0.3, 0.7, 1.0])
def test_piv_measures_small_displacements_without_mask_auto(shift):
	_, _, utable, _, _, _ = _run_piv(*_soft_texture_pair(shift, contrast=12), mask_auto=False)

	assert np.median(utable) == pytest.approx(shift, abs=0.1)


@pytest.mark.parametrize("row, column", [(5, 1), (5, 32), (1, 5), (32, 5)])
def test_subpixgauss_leaves_out_a_peak_on_the_border(row, column):
	correlation = np.ones((32, 32, 1))
	correlation[row - 1, column - 1, 0] = 255

	vector = subpixgauss(correlation, 16, np.array([column]), np.array([row]), np.array([1]), 1.0)

	assert np.all(vector == 0)
