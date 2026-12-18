"""Build a local 576-dimensional MobileNetV3 Small feature extractor.

Source weights: https://huggingface.co/timm/mobilenetv3_small_100.lamb_in1k
(timm, Apache-2.0, https://www.apache.org/licenses/LICENSE-2.0)
ONNX conversion by onnx-community. The only changes to the network are removing
the classifier head, flattening the pooled features, and fixing the input shape.
No image or other inference data is sent to the model host.
"""

import hashlib
from pathlib import Path
from urllib.request import urlopen

import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper

URL = (
    "https://huggingface.co/onnx-community/mobilenetv3_small_100.lamb_in1k/"
    "resolve/b1a19675d33130739e56503b5bfd6534a0f9e01d/onnx/model.onnx"
)
SHA256 = "d36eea8c3298d339c232581dff18beed6651eacd607d0a531b7bdb100f8dc713"
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def prepare(path):
    """Fetch and verify the published weights, then write the smaller graph."""
    path = Path(path)
    with urlopen(URL, timeout=90) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("Unexpected MobileNetV3 download. Check source and digest.")
    model = onnx.load_model_from_string(data)
    graph = model.graph
    pool = next(
        i
        for i, n in enumerate(graph.node)
        if n.name == "/global_pool/pool/GlobalAveragePool"
    )
    del graph.node[pool + 1 :]
    graph.node.append(
        helper.make_node("Flatten", [graph.node[pool].output[0]], ["features"], axis=1)
    )
    used = {name for node in graph.node for name in node.input}
    keep = [t for t in graph.initializer if t.name in used]
    del graph.initializer[:]
    graph.initializer.extend(keep)
    graph.input[0].CopyFrom(
        helper.make_tensor_value_info(
            "pixel_values", TensorProto.FLOAT, [1, 3, 200, 320]
        )
    )
    graph.output[0].CopyFrom(
        helper.make_tensor_value_info("features", TensorProto.FLOAT, [1, 576])
    )
    model.doc_string = __doc__
    onnx.checker.check_model(model)
    path.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, path)


class Embedder:
    def __init__(self, path):
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(path), options, providers=["CPUExecutionProvider"]
        )

    def embed(self, art):
        """Input is a 320 by 200 RGB artwork crop, identical to site/model.js."""
        if art.shape != (200, 320, 3) or art.dtype != np.uint8:
            raise ValueError("Expected 320x200 uint8 RGB artwork crop")
        x = (art.astype(np.float32) / 255 - MEAN) / STD
        rgb = np.ascontiguousarray(x.transpose(2, 0, 1)[None])
        (features,) = self.session.run(["features"], {"pixel_values": rgb})
        return features[0] / max(np.linalg.norm(features[0]), 1e-12)
