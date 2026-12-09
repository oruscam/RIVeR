"""Mean error and uncertainty ellipses use only the points in the solve (issue #265)."""

import numpy as np

from river.core.coordinate_transform import get_camera_solution

# Known camera: 1000 px focal, looking down at a 20 x 20 m patch from 30 m.
P = np.array([[1000.0, 0, 640, 0], [0, 1000.0, 360, 0], [0, 0, 1, 30.0]])


def make_points(n=20, noise=1.0, seed=0):
	rng = np.random.default_rng(seed)
	X, Y, Z = rng.uniform(-10, 10, n), rng.uniform(-10, 10, n), rng.uniform(0, 2, n)
	uvw = P @ np.vstack([X, Y, Z, np.ones(n)])
	x, y = uvw[:2] / uvw[2] + rng.normal(0, noise, (2, n))
	return {"X": X, "Y": Y, "Z": Z, "x": x, "y": y}


def subset(points, mask):
	return {k: v[mask] for k, v in points.items()}


def axes(solution):
	return np.array([[e["width"], e["height"]] for e in solution["uncertainty_ellipses"]])


def test_unselected_outlier_is_left_out_of_mean_error_and_ellipses():
	full = make_points()
	full["x"][7] += 1500  # misplaced, unselected point
	used = np.arange(20) != 7

	result = get_camera_solution(subset(full, used), full_grp_dict=full)
	errors = np.array(result["reprojection_errors"])

	# Table errors still cover every point, the outlier included
	assert len(errors) == len(result["uncertainty_ellipses"]) == 20
	assert errors[7] > 1000
	assert np.isclose(result["error"], errors[used].mean())
	assert result["error"] < 5

	# Other points' ellipses are the same as if the outlier did not exist
	clean = get_camera_solution(subset(full, used))
	assert np.allclose(axes(result)[used], axes(clean))
	assert axes(result).max() < 50


def test_unchecking_a_bad_point_lowers_mean_error():
	full = make_points()
	full["y"][3] += 40  # badly clicked point

	with_bad = get_camera_solution(full)
	used = np.arange(20) != 3
	without_bad = get_camera_solution(subset(full, used), full_grp_dict=full)

	assert without_bad["error"] < with_bad["error"]


def test_ellipses_follow_image_position_not_list_order():
	full = make_points()
	order = np.random.default_rng(1).permutation(20)

	base = axes(get_camera_solution(full))
	shuffled = axes(get_camera_solution(subset(full, order)))

	assert np.allclose(shuffled, base[order])


def test_optimize_mean_error_uses_chosen_points():
	full = make_points(n=25)
	result = get_camera_solution(full, optimize_solution=True)
	errors = np.array(result["reprojection_errors"])

	assert len(errors) == len(result["uncertainty_ellipses"]) == 25
	assert np.isclose(result["error"], errors[list(result["point_indices"])].mean())
