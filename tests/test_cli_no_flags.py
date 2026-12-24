"""CLI parsing of the --no-* switches in piv-test, piv-analyze and analyze-all."""
import inspect
from unittest.mock import patch

import pytest

from river.cli.__main__ import cli
from river.core.piv_pipeline import run_analyze_all, run_test
from tests.cli_helpers import make_runner
from tests.test_cli_iwave_options import _invoke_analyze_all

# Short aliases keep meaning "off"
PIV_FLAGS = {
	"--no-multipass": "multipass", "-mp": "multipass",
	"--no-standard-filter": "standard_filter", "-sf": "standard_filter",
	"--no-median-test-filter": "median_test_filter", "-mf": "median_test_filter",
	"--no-filter-grayscale": "filter_grayscale", "-fg": "filter_grayscale",
	"--no-filter-clahe": "filter_clahe", "-fc": "filter_clahe",
}
ANALYZE_ALL_FLAGS = {
	"--no-standard-filter": "standard_filter", "-sf": "standard_filter",
	"--no-median-test-filter": "median_test_filter", "-mf": "median_test_filter",
	"--no-filter-clahe": "filter_clahe", "-fc": "filter_clahe",
}


def _bound_args(mock, func):
	"""Arguments the command passed to the mocked core function, by name."""
	return inspect.signature(func).bind(*mock.call_args.args, **mock.call_args.kwargs).arguments


def _invoke_piv_test(tmp_path, *extra):
	image = tmp_path / "frame.jpg"
	image.write_bytes(b"")
	with patch("river.cli.commands.piv_pipeline.run_test", return_value={}) as mock_run:
		result = make_runner().invoke(cli, ["piv-test", str(image), str(image), *extra])
	return result, _bound_args(mock_run, run_test)


def _invoke_piv_analyze(tmp_path, *extra):
	with patch("river.cli.commands.piv_pipeline.run_analyze_all", return_value={}) as mock_run:
		result = make_runner().invoke(cli, ["piv-analyze", str(tmp_path), "-w", str(tmp_path), *extra])
	return result, _bound_args(mock_run, run_analyze_all)


@pytest.mark.parametrize("invoke", [_invoke_piv_test, _invoke_piv_analyze])
@pytest.mark.parametrize("flag, param", PIV_FLAGS.items())
def test_piv_no_flag_turns_option_off(tmp_path, invoke, flag, param):
	result, args = invoke(tmp_path)
	assert result.exit_code == 0, result.output
	assert args[param] is True

	result, args = invoke(tmp_path, flag)
	assert result.exit_code == 0, result.output
	assert args[param] is False


@pytest.mark.parametrize("invoke", [_invoke_piv_test, _invoke_piv_analyze])
@pytest.mark.parametrize("flags, expected", [
	([], False), (["--mask-auto"], True), (["--mask-auto", "--no-mask-auto"], False), (["--mask-auto", "-ma"], False),
])
def test_piv_mask_auto_is_off_unless_asked(tmp_path, invoke, flags, expected):
	result, args = invoke(tmp_path, *flags)
	assert result.exit_code == 0, result.output
	assert args["mask_auto"] is expected


@pytest.mark.parametrize("flag, param", ANALYZE_ALL_FLAGS.items())
def test_analyze_all_no_flag_turns_option_off(tmp_path, flag, param):
	result, mock_run = _invoke_analyze_all(tmp_path)
	assert result.exit_code == 0, result.output
	assert mock_run.call_args.kwargs["piv_options"][param] is True

	result, mock_run = _invoke_analyze_all(tmp_path, flag)
	assert result.exit_code == 0, result.output
	assert mock_run.call_args.kwargs["piv_options"][param] is False
