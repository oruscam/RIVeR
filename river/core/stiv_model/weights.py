"""STIV weights: location check and download (stdlib only).

Stdlib-only so CI can run it before deps are installed:
    python -m river.core.stiv_model.weights [--force] [--dest DIR]
"""
from __future__ import annotations

import hashlib
import json
import shutil
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

# Bump URL + SHA256 together (new folder per version, never overwrite).
STIV_WEIGHTS_URL = "https://stiv-weights.s3.us-east-2.amazonaws.com/v1/angle.zip"
STIV_WEIGHTS_SHA256 = "bee7a68a0feff586c4cbb6922ea9607ecc58dcbed58bcfed7288c06dc62eaf20"

MODEL_DIR = Path(__file__).parent
REQUIRED_FILES = (
	"angle/seed1/best_model.pth",
	"angle/seed2/best_model.pth",
	"angle/seed3/best_model.pth",
	"sign/sign_model.pth",
)


class WeightsError(Exception):
	pass


def weights_status(model_dir: Path = MODEL_DIR) -> dict:
	"""Which required weight files are missing."""
	missing = [str(model_dir / f) for f in REQUIRED_FILES if not (model_dir / f).is_file()]
	return {"available": not missing, "missing": missing}


def _fetch(url: str, dest: Path) -> str:
	"""Stream url to dest; return its SHA256."""
	try:
		from tqdm import tqdm
	except ImportError:
		tqdm = None

	sha = hashlib.sha256()
	with urllib.request.urlopen(url, timeout=60) as resp, open(dest, "wb") as out:
		total = int(resp.headers.get("Content-Length") or 0) or None
		# Progress on stderr: stdout is the JSON response.
		bar = tqdm(total=total, unit="B", unit_scale=True, desc="STIV weights", leave=False, disable=not sys.stderr.isatty()) if tqdm else None
		while chunk := resp.read(1 << 16):
			out.write(chunk)
			sha.update(chunk)
			if bar:
				bar.update(len(chunk))
		if bar:
			bar.close()
	return sha.hexdigest()


def download_weights(
	model_dir: Path = MODEL_DIR,
	force: bool = False,
	url: str = STIV_WEIGHTS_URL,
	sha256: str = STIV_WEIGHTS_SHA256,
) -> dict:
	"""Download, verify and unpack the weights zip into model_dir."""
	model_dir = Path(model_dir)
	status = weights_status(model_dir)
	if status["available"] and not force:
		return {**status, "downloaded": False, "path": str(model_dir)}

	with tempfile.TemporaryDirectory() as tmp:
		zip_path = Path(tmp) / "angle.zip"
		try:
			digest = _fetch(url, zip_path)
		except OSError as err:
			raise WeightsError(f"Could not download STIV weights from {url}: {err}") from err

		if digest != sha256:
			raise WeightsError(f"STIV weights checksum mismatch: expected {sha256}, got {digest}.")

		extract_dir = Path(tmp) / "extract"
		with zipfile.ZipFile(zip_path) as zf:
			zf.extractall(extract_dir)

		for sub in ("angle", "sign"):
			if not (extract_dir / sub).is_dir():
				raise WeightsError(f"STIV weights zip has no top-level '{sub}/' folder.")
		try:
			for sub in ("angle", "sign"):
				shutil.copytree(extract_dir / sub, model_dir / sub, dirs_exist_ok=True)
		except PermissionError as err:
			raise WeightsError(f"No write permission for {model_dir}: {err}") from err

	status = weights_status(model_dir)
	if not status["available"]:
		raise WeightsError(f"STIV weights incomplete after download: {status['missing']}")
	return {**status, "downloaded": True, "path": str(model_dir)}


def main(argv: list[str] | None = None) -> int:
	import argparse

	parser = argparse.ArgumentParser(description="Download the STIV model weights.")
	parser.add_argument("--force", action="store_true", help="Download again even if present.")
	parser.add_argument("--dest", type=Path, default=MODEL_DIR, help="Target folder (default: this package).")
	args = parser.parse_args(argv)
	try:
		print(json.dumps(download_weights(args.dest, force=args.force)))
	except WeightsError as err:
		print(f"::error::{err}", file=sys.stderr)
		return 1
	return 0


if __name__ == "__main__":
	sys.exit(main())
