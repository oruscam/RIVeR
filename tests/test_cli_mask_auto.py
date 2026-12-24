"""CLI parsing of --mask-auto/--no-mask-auto in analyze-all."""
from tests.test_cli_iwave_options import _invoke_analyze_all


def test_mask_auto_off_by_default(tmp_path):
	result, mock_run = _invoke_analyze_all(tmp_path)
	assert result.exit_code == 0, result.output
	assert mock_run.call_args.kwargs["piv_options"]["mask_auto"] is False


def test_mask_auto_on_stays_out_of_the_hash(tmp_path):
	result, mock_run = _invoke_analyze_all(tmp_path, "--mask-auto")
	assert result.exit_code == 0, result.output
	# Left out when on, so PIV caches made before the flag existed stay valid
	assert "mask_auto" not in mock_run.call_args.kwargs["piv_options"]


def test_no_mask_auto_reaches_piv_options(tmp_path):
	result, mock_run = _invoke_analyze_all(tmp_path, "--no-mask-auto")
	assert result.exit_code == 0, result.output
	assert mock_run.call_args.kwargs["piv_options"]["mask_auto"] is False
