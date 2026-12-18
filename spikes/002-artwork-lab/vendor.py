"""Install the lab's browser runtimes. No npm, install scripts or CDN at runtime."""

import tarfile
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen

DEST = Path(__file__).resolve().parent / "site" / "vendor"
OPENCV = (
    "https://registry.npmjs.org/@techstark/opencv-js/-/opencv-js-4.12.0-release.1.tgz",
    "e5745fae26adb6ba79e90ef3bf3b639b5b696187f7230c1b346785bc4a759a85",
)
ORT = (
    "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.22.0.tgz",
    "e293551f9d36d003e293d0f2937fee7b3dfdcef76d71d1449b55e2d4157c7aea",
)
# ONNX Runtime Web does not include LICENSE in its npm archive.
MIT = (
    "https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/LICENSE",
    "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c",
)
DIGESTS = {
    "opencv.js": "bd0c3e6448043de04f6a64a12cb7b759f78c3ab8f7c35c9f2e0f71c88bb17103",
    "ort.wasm.min.js": "65e09376df69107e881b5c34d2d37aed333a366b6d941073ec518168e269b87d",
    "ort-wasm-simd-threaded.mjs": "30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8",
    "ort-wasm-simd-threaded.wasm": "71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4",
}


def verify(data, digest, name):
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"SHA256 mismatch for {name}")
    return data


def fetch(url, digest):
    with urlopen(url, timeout=120) as response:
        return verify(response.read(32_000_000), digest, url)


def install():
    files = {}
    for source, prefix in [(OPENCV, "opencv"), (ORT, "ort")]:
        with tarfile.open(fileobj=BytesIO(fetch(*source)), mode="r:gz") as archive:
            for name, digest in DIGESTS.items():
                if name.startswith(prefix):
                    data = archive.extractfile("package/dist/" + name).read()
                    files[name] = verify(data, digest, name)
            if source == OPENCV:
                apache = archive.extractfile("package/LICENSE").read().decode("utf-8")

    files[
        "LICENSES.txt"
    ] = f"""OpenCV.js (@techstark/opencv-js 4.12.0-release.1) and MobileNetV3 Small
https://github.com/TechStark/opencv-js
https://huggingface.co/timm/mobilenetv3_small_100.lamb_in1k
https://huggingface.co/onnx-community/mobilenetv3_small_100.lamb_in1k

The lab modifies the ONNX export by removing its classifier, flattening
the pooled features and fixing the input dimensions. Apache License 2.0
applies to OpenCV.js and the MobileNetV3 Small weights.

{apache}

ONNX Runtime Web 1.22.0
https://github.com/microsoft/onnxruntime

{fetch(*MIT).decode("utf-8")}""".encode("utf-8")

    DEST.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        (DEST / name).write_bytes(data)
    print(f"Verified and installed {len(files)} browser assets in {DEST}")


if __name__ == "__main__":
    install()
