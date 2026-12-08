"""Measure a reference camera with feature tracking and animate a still locally."""

import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np


def progress(text):
    print(f"FRAME_X_PROGRESS {text}", flush=True)


def match(previous, current):
    points = cv2.goodFeaturesToTrack(previous, 600, 0.012, 7)
    if points is None or len(points) < 8:
        return None
    new, found, _ = cv2.calcOpticalFlowPyrLK(previous, current, points, None)
    if new is None:
        return None
    back, returned, _ = cv2.calcOpticalFlowPyrLK(current, previous, new, None)
    if back is None:
        return None
    stable = (found.ravel() == 1) & (returned.ravel() == 1)
    stable &= np.linalg.norm((back - points).reshape(-1, 2), axis=1) < 1.25
    before, after = points[stable].reshape(-1, 2), new[stable].reshape(-1, 2)
    if len(before) < 8:
        return None
    affine, consensus = cv2.estimateAffinePartial2D(before, after, method=cv2.RANSAC,
                                                   ransacReprojThreshold=2)
    if affine is None:
        return None
    supported = before[consensus.ravel().astype(bool)]
    height, width = current.shape
    if len(supported) < max(8, len(before) * 0.55):
        return None
    if np.any(np.ptp(supported, axis=0) < (width * 0.2, height * 0.2)):
        return None
    return np.vstack([affine, (0, 0, 1)])


def trajectory(filename, count):
    capture = cv2.VideoCapture(filename)
    if not capture.isOpened():
        raise ValueError("OpenCV could not open the prepared reference video.")
    positions = [np.eye(3)]
    pending, recovered = 0, 0
    progress("Tracking reference features…")
    try:
        ok, frame = capture.read()
        if not ok:
            raise ValueError("The reference has no decodable frames.")
        previous = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        for _ in range(1, count):
            ok, frame = capture.read()
            if not ok:
                raise ValueError("The reference ended during camera tracking.")
            current = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            step = match(previous, current)
            if step is None:
                pending += 1
                if pending > 3:
                    raise ValueError("Camera tracking lost the shot. Trim to one textured, continuous shot.")
                continue
            total = step @ positions[-1]
            positions.extend([None] * pending)
            positions.append(total)
            recovered += pending
            pending = 0
            previous = current
    finally:
        capture.release()
    if pending or recovered > (count - 1) / 4:
        raise ValueError("Camera tracking found too few reliable frames. Use a textured, continuous shot.")
    height, width = previous.shape
    center = np.array([width / 2, height / 2, 1])
    good = [index for index, matrix in enumerate(positions) if matrix is not None]
    components = []
    for index in good:
        matrix = positions[index]
        dx, dy = (matrix @ center - center)[:2] / (width, height)
        a, b = matrix[:2, 0]
        components.append((dx, dy, math.log(math.hypot(a, b)), math.atan2(b, a)))
    values = np.array(components)
    values[:, 3] = np.unwrap(values[:, 3])
    return np.column_stack([np.interp(np.arange(count), good, values[:, k]) for k in range(4)]), recovered


def render(job, path_values):
    image = cv2.imread(job["target"], cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("OpenCV could not read the target still.")
    width, height = job["width"], job["height"]
    center = np.array([(width - 1) / 2, (height - 1) / 2])
    source_center = np.array([(image.shape[1] - 1) / 2, (image.shape[0] - 1) / 2])
    base_scale = max(width / image.shape[1], height / image.shape[0])
    matrices, crop = [], 1.0
    corners = np.array([[x, y, 1] for x in (0, width - 1) for y in (0, height - 1)])
    for dx, dy, scale, angle in path_values * job["strength"]:
        a, b = math.exp(scale) * np.array([math.cos(angle), math.sin(angle)])
        linear = np.array([[a, -b], [b, a]])
        translation = center + np.array([dx * width, dy * height]) - linear @ center
        matrix = np.vstack([np.column_stack((linear, translation)), (0, 0, 1)])
        needed = corners @ np.linalg.inv(matrix).T
        available = np.maximum(source_center, 0.5) * base_scale
        crop = max(crop, np.max(np.abs(needed[:, :2] - center) / available))
        matrices.append(matrix)
    scale = base_scale * crop
    offset = center - scale * source_center
    base = np.array([[scale, 0, offset[0]], [0, scale, offset[1]], [0, 0, 1]])
    writer = cv2.VideoWriter(job["output"], cv2.VideoWriter_fourcc(*"mp4v"), job["fps"], (width, height))
    if not writer.isOpened():
        raise ValueError("OpenCV could not create the camera transfer video.")
    progress("Applying tracked camera motion…")
    try:
        for matrix in matrices:
            frame = cv2.warpAffine(image, (matrix @ base)[:2], (width, height),
                                   flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            writer.write(frame)
    finally:
        writer.release()
    return crop


def main(job):
    cv2.setNumThreads(2)
    cv2.setRNGSeed(42)
    values, recovered = trajectory(job["reference"], job["frames"])
    crop = render(job, values)
    dx, dy, scale, angle = values[-1] * job["strength"]
    stats = {"trackedFrames": len(values) - recovered, "interpolatedFrames": recovered,
             "cropZoom": round(float(crop), 4), "end": {"x": round(float(dx), 4), "y": round(float(dy), 4),
             "zoom": round(math.exp(scale), 4), "rotationDegrees": round(math.degrees(angle), 4)}}
    Path(job["stats"]).write_text(json.dumps(stats), encoding="utf-8")


if __name__ == "__main__":
    main(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
