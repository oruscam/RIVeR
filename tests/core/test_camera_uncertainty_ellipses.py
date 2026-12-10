"""Uncertainty ellipses from a bootstrap of the camera solution (issue #266)."""

import time

import numpy as np

from river.core.coordinate_transform import _pixels_to_ground, get_camera_solution

# Oblique camera: 1000 px focal, 1280 x 720 frame, 20 m back and 10 m up, tilted down.
_t = np.radians(30)
_R = np.array([[1, 0, 0], [0, -np.sin(_t), -np.cos(_t)], [0, np.cos(_t), -np.sin(_t)]])
_K = np.array([[1000.0, 0, 640], [0, 1000.0, 360], [0, 0, 1]])
P_TRUE = _K @ np.hstack([_R, -_R @ np.array([[0.0], [-20.0], [10.0]])])


def project(P, X, Y, Z):
	uvw = P @ np.vstack([X, Y, Z, np.ones(len(X))])
	return (uvw[:2] / uvw[2]).T


def make_points(n=20, noise=1.0, seed=0, x_range=(-10, 10), y_range=(0, 20)):
	rng = np.random.default_rng(seed)
	X, Y, Z = rng.uniform(*x_range, n), rng.uniform(*y_range, n), rng.uniform(0, 1, n)
	xy = project(P_TRUE, X, Y, Z) + rng.normal(0, noise, (n, 2))
	return {"X": X, "Y": Y, "Z": Z, "x": xy[:, 0], "y": xy[:, 1]}


def inside(ellipse, point):
	d = np.asarray(point) - np.asarray(ellipse["center"])
	a = np.radians(ellipse["angle"])
	u = d[0] * np.cos(a) + d[1] * np.sin(a)
	v = -d[0] * np.sin(a) + d[1] * np.cos(a)
	return (u / (ellipse["width"] / 2)) ** 2 + (v / (ellipse["height"] / 2)) ** 2 <= 1


def area(ellipse):
	return ellipse["width"] * ellipse["height"]


def test_true_positions_fall_inside_at_least_95_percent():
	# Ellipse = camera + click error, centred on the click: covers the true position >= 95 %
	hits_px, hits_m, total = 0, 0, 0
	for seed in range(60):
		pts = make_points(n=15, seed=seed)
		result = get_camera_solution(pts)
		clicks = np.column_stack((pts["x"], pts["y"]))
		truth = project(P_TRUE, pts["X"], pts["Y"], pts["Z"])
		hits_px += sum(inside(e, t) for e, t in zip(result["uncertainty_ellipses"], truth))

		ground = _pixels_to_ground(np.array(result["camera_matrix"]), clicks, pts["Z"])
		dist = np.hypot(ground[:, 0] - pts["X"], ground[:, 1] - pts["Y"])
		hits_m += np.sum(dist <= np.array(result["ground_uncertainty"]))
		total += len(truth)
	assert 0.95 <= hits_px / total < 0.995
	assert hits_m / total >= 0.95


def test_ellipses_grow_away_from_the_control_points():
	# Solve points only in one corner of the water patch; probe the far corner
	pts = make_points(n=15, seed=3, x_range=(-10, -5), y_range=(0, 5))
	far = {"X": np.array([8.0]), "Y": np.array([18.0]), "Z": np.array([0.5])}
	full = {k: np.concatenate([pts[k], far[k]]) for k in ("X", "Y", "Z")}
	full["x"], full["y"] = np.append(pts["x"], 0.0), np.append(pts["y"], 0.0)

	result = get_camera_solution(pts, full_grp_dict=full)
	areas = np.array([area(e) for e in result["uncertainty_ellipses"]])
	ground = np.array(result["ground_uncertainty"])
	assert areas[-1] > 10 * areas[:-1].max()
	assert ground[-1] > 3 * ground[:-1].max()


def test_ellipses_do_not_depend_on_point_order():
	pts = make_points()
	order = np.random.default_rng(1).permutation(20)
	base = get_camera_solution(pts)["uncertainty_ellipses"]
	shuffled = get_camera_solution({k: v[order] for k, v in pts.items()})["uncertainty_ellipses"]
	base_m = get_camera_solution(pts)["ground_uncertainty"]
	shuffled_m = get_camera_solution({k: v[order] for k, v in pts.items()})["ground_uncertainty"]
	for i, j in enumerate(order):
		assert np.isclose(area(shuffled[i]), area(base[j]))
		assert np.allclose(shuffled[i]["center"], base[j]["center"])
		assert np.isclose(shuffled_m[i], base_m[j])


def test_response_shape_is_kept():
	pts = make_points()
	result = get_camera_solution(pts)
	ellipses = result["uncertainty_ellipses"]
	assert len(ellipses) == len(result["ground_uncertainty"]) == 20
	for e, x, y in zip(ellipses, pts["x"], pts["y"]):
		assert set(e) == {"center", "width", "height", "angle"}
		assert np.allclose(e["center"], [x, y])  # centred on the click


def test_forty_points_solve_under_two_seconds():
	pts = make_points(n=40)
	for optimize in (False, True):
		start = time.perf_counter()
		get_camera_solution(pts, optimize_solution=optimize)
		assert time.perf_counter() - start < 2
