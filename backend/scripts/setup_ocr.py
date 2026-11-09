"""项目本地安装OCR简体中文模型，不修改系统或要求root权限。"""

import hashlib
import shutil
import urllib.request
from pathlib import Path

DESTINATION = Path(__file__).resolve().parents[1] / "data" / "ocr"
MODEL_URL = "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/chi_sim.traineddata"
MODEL_SHA256 = "a5fcb6f0db1e1d6d8522f39db4e848f05984669172e584e8d76b6b3141e1f730"


def main() -> None:
    with urllib.request.urlopen(MODEL_URL, timeout=30) as response:
        raw = response.read(8 * 1024 * 1024)
    if hashlib.sha256(raw).hexdigest() != MODEL_SHA256:
        raise RuntimeError("OCR模型校验失败，未安装。")
    english = Path("/usr/share/tesseract-ocr/5/tessdata/eng.traineddata")
    if not english.is_file():
        raise RuntimeError("请先安装tesseract及英文语言包，或手工配置OCR_TESSDATA_DIR。")
    DESTINATION.mkdir(parents=True, exist_ok=True)
    (DESTINATION / "chi_sim.traineddata").write_bytes(raw)
    shutil.copyfile(english, DESTINATION / "eng.traineddata")
    print("项目本地OCR简体中文与英文模型安装完成。")


if __name__ == "__main__":
    main()
