"""Analyze a single in-memory MP4. stdout is a packed, time-indexed face track."""
import io
from contextlib import contextmanager
import struct
import sys
from zipfile import ZipFile
from pathlib import Path

import av
import mediapipe as mp
import numpy as np

vision = mp.tasks.vision
options = vision.FaceLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(model_asset_path=str(Path(__file__).with_name("face.task"))),
    running_mode=vision.RunningMode.VIDEO,
    num_faces=2,
    min_face_detection_confidence=0.38,
    output_facial_transformation_matrixes=True,
)


def detect(image, detector, crop_detector, box_detector, ms):
    result = detector.detect_for_video(image, ms)
    faces = []

    def append(result, left, top, width, height):
        for points, matrix in zip(result.face_landmarks, result.facial_transformation_matrixes, strict=True):
            if len(points) != 478:
                raise ValueError("Unexpected landmark count")
            xy = np.array([(point.x, point.y) for point in points])
            xy = (xy * [width, height] + [left, top]) / [image.width, image.height]
            if any(np.linalg.norm((other[1] - xy[1]) * [image.width, image.height])
                   < np.ptp(xy[:468, 0]) * image.width * 0.55 for other, _ in faces):
                continue
            faces.append((xy, matrix))

    append(result, 0, 0, image.width, image.height)
    w, h = image.width, image.height
    side = min(w, h, round(max(w, h) * 0.65))
    if w >= h:
        regions = [(0, (h - side) // 2), (w - side, (h - side) // 2)]
    else:
        regions = [(0, round((h - side) * offset)) for offset in (0.28, 0.72, 0, 1)]
    boxes = []
    for left, top in regions:
        if len(faces) == 2:
            break
        tile = image.numpy_view()[top:top + side, left:left + side]
        crop = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(tile))
        append(crop_detector.detect(crop), left, top, side, side)
        if len(faces) < 2:
            for detection in box_detector.detect(crop).detections:
                b = detection.bounding_box
                x, y = max(0, left + b.origin_x), max(0, top + b.origin_y)
                right = min(w, left + b.origin_x + b.width)
                bottom = min(h, top + b.origin_y + b.height)
                if min(right - x, bottom - y) >= 20:
                    boxes.append((detection.categories[0].score, x/w, y/h, (right-x)/w, (bottom-y)/h))

    # A box and a landmark mesh of the same person must only count once.
    occupied = []
    for xy, _ in faces:
        occupied.append((*xy[:468].min(axis=0), *np.ptp(xy[:468], axis=0)))
    extra = []
    for _, x, y, width, height in sorted(boxes, reverse=True):
        if len(occupied) == 2:
            break
        if any(abs(x + width/2 - a - c/2) < 0.55 * max(width, c) and
               abs(y + height/2 - b - d/2) < 0.55 * max(height, d)
               for a, b, c, d in occupied):
            continue
        extra.append((x, y, width, height))
        occupied.append(extra[-1])
    return faces, extra


@contextmanager
def detectors():
    with ZipFile(Path(__file__).with_name("face.task")) as archive:
        box_options = vision.FaceDetectorOptions(
            base_options=mp.tasks.BaseOptions(model_asset_buffer=archive.read("face_detector.tflite")),
            min_detection_confidence=0.7,
        )
    crop_options = vision.FaceLandmarkerOptions(
        base_options=options.base_options, min_face_detection_confidence=0.35,
        output_facial_transformation_matrixes=True,
    )
    with (
        vision.FaceLandmarker.create_from_options(options) as detector,
        vision.FaceLandmarker.create_from_options(crop_options) as crop_detector,
        vision.FaceDetector.create_from_options(box_options) as box_detector,
    ):
        yield detector, crop_detector, box_detector


def analyze():
    data = io.BytesIO(sys.stdin.buffer.read())
    with av.open(data, format="mp4") as video, detectors() as landmarks:
        stream = video.streams.video[0]
        if stream.cctx.width * stream.cctx.height > 4096 * 2160:
            raise ValueError("Oversized video")
        start = stream.start_time
        last = -100
        for frame in video.decode(stream):
            if frame.pts is None:
                continue
            if start is None:
                start = frame.pts
            ms = round((frame.pts - start) * frame.time_base * 1000)
            if ms > 600000:
                raise ValueError("Clip exceeds 10 minutes")
            if ms < 0 or ms - last < 49:
                continue
            last = ms
            pixels = frame.to_ndarray(format="rgb24")
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(pixels))
            faces, boxes = detect(image, *landmarks, ms)
            # Lower 16 bits count meshes. Upper 16 bits count trailing XYWH boxes.
            output = sys.stdout.buffer
            output.write(struct.pack("<IHH", ms, len(faces), len(boxes)))
            for xy, matrix in faces:
                output.write(struct.pack("<5f", matrix[0, 2], -matrix[1, 2], matrix[2, 2],
                                         matrix[0, 1], matrix[1, 1]))
                output.write(np.clip(np.rint(xy * 16384), -32768, 32767).astype("<i2").tobytes())
            for box in boxes:
                output.write(struct.pack("<4f", *box))


if __name__ == "__main__":
    analyze()
