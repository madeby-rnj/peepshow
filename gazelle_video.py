"""Render local video with Gaze-LLE's estimated in-frame targets."""

import argparse
import sys
from fractions import Fraction
from pathlib import Path


def head_boxes(faces, boxes):
    mesh_boxes = []
    for points, _ in faces:
        left, top = points[:468].min(axis=0)
        right, bottom = points[:468].max(axis=0)
        mesh_boxes.append((left, top, right - left, bottom - top))
    heads = []
    for x, y, width, height in [*mesh_boxes, *boxes]:
        left, top = max(0, x - 0.12 * width), max(0, y - 0.32 * height)
        right, bottom = min(1, x + 1.12 * width), min(1, y + 1.06 * height)
        if left < right and top < bottom:
            heads.append((float(left), float(top), float(right), float(bottom)))
    return sorted(heads)


def render(args):
    import av
    import mediapipe as mp
    import numpy as np
    import torch
    from gazelle.model import get_gazelle_model
    from PIL import Image, ImageDraw

    from track import detect, detectors

    device = args.device or ("cuda" if torch.cuda.is_available() else "cpu")
    model, transform = get_gazelle_model("gazelle_dinov2_vitb14_inout")
    model.load_gazelle_state_dict(
        torch.load(args.checkpoint, map_location="cpu", weights_only=True)
    )
    model = model.to(device).eval()
    time_base = Fraction(1, 90000)
    predictions = 0
    accepted = 0
    with av.open(str(args.video)) as source, detectors() as landmarks:
        video = source.streams.video[0]
        start = None
        previous_ms = -1
        last_prediction = -args.interval_ms
        targets = []
        count = 0
        with args.output.open("xb") as destination:
            try:
                with av.open(destination, mode="w", format="mp4") as output:
                    stream = output.add_stream("libx264", rate=video.average_rate or 30)
                    width, height = video.cctx.width, video.cctx.height
                    stream.cctx.width = width + width % 2
                    stream.cctx.height = height + height % 2
                    stream.cctx.pix_fmt = "yuv420p"
                    for frame in source.decode(video):
                        if frame.time is None:
                            continue
                        if start is None:
                            start = frame.time
                        elapsed = frame.time - start
                        if args.seconds is not None and elapsed >= args.seconds:
                            break
                        ms = round(elapsed * 1000)
                        if ms <= previous_ms:
                            continue
                        previous_ms = ms
                        pixels = frame.to_ndarray(format="rgb24")
                        image = Image.fromarray(pixels)
                        if ms - last_prediction >= args.interval_ms:
                            last_prediction = ms
                            media = mp.Image(
                                image_format=mp.ImageFormat.SRGB,
                                data=np.ascontiguousarray(pixels),
                            )
                            faces, boxes = detect(media, *landmarks, ms)
                            heads = head_boxes(faces, boxes)
                            targets = []
                            if heads:
                                predictions += 1
                                inputs = {
                                    "images": transform(image).unsqueeze(0).to(device),
                                    "bboxes": [heads],
                                }
                                with torch.inference_mode():
                                    result = model(inputs)
                                for head, heatmap, in_frame in zip(
                                    heads, result["heatmap"][0], result["inout"][0], strict=True
                                ):
                                    if in_frame.item() >= args.in_frame:
                                        height, width = heatmap.shape
                                        row, col = divmod(heatmap.argmax().item(), width)
                                        targets.append(
                                            (head, (col + 0.5) / width, (row + 0.5) / height)
                                        )
                                accepted += len(targets)
                        draw = ImageDraw.Draw(image)
                        w, h = image.size
                        radius = max(4, round(min(w, h) / 100))
                        for (left, top, right, bottom), x, y in targets:
                            origin = ((left + right) * w / 2, (top + bottom) * h / 2)
                            x, y = x * w, y * h
                            stroke = max(2, radius // 2)
                            draw.line([origin, (x, y)], fill="#7cf3ff", width=stroke)
                            draw.ellipse(
                                (x - radius, y - radius, x + radius, y + radius),
                                outline="#7cf3ff",
                                width=stroke,
                            )
                        draw.text(
                            (10, 10), "Gaze-LLE estimate", fill="white",
                            stroke_width=2, stroke_fill="black",
                        )
                        annotated = av.VideoFrame.from_image(image)
                        annotated.pts = round(elapsed / time_base)
                        annotated.time_base = time_base
                        for packet in stream.encode(annotated):
                            output.mux(packet)
                        count += 1
                    if not count:
                        raise ValueError("No decodable video frames")
                    for packet in stream.encode():
                        output.mux(packet)
            except BaseException:
                destination.close()
                args.output.unlink()
                raise
    print(
        f"Rendered {count} frames. Evaluated {predictions} frames with faces "
        f"and drew {accepted} sampled targets."
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path, help="New MP4 file")
    parser.add_argument("--checkpoint", required=True, type=Path,
                        help="Official gazelle_dinov2_vitb14_inout.pt")
    parser.add_argument("--gazelle-source", type=Path,
                        help="Path to the official Gaze-LLE source checkout")
    parser.add_argument("--device", choices=("cpu", "cuda"))
    parser.add_argument("--interval-ms", type=int, default=200)
    parser.add_argument("--in-frame", type=float, default=0.5)
    parser.add_argument("--seconds", type=float, help="Limit the output to a short preview")
    args = parser.parse_args()
    if args.interval_ms < 1 or not 0 <= args.in_frame <= 1:
        parser.error("Use a positive interval and an in-frame threshold from 0 to 1.")
    if args.seconds is not None and not args.seconds > 0:
        parser.error("--seconds must be positive.")
    if args.output.suffix.lower() != ".mp4" or args.output.exists():
        parser.error("Choose a new .mp4 output path.")
    for path in (args.video, args.checkpoint):
        if not path.is_file():
            parser.error(f"File not found: {path}")
    if args.gazelle_source is not None:
        if not (args.gazelle_source / "gazelle" / "model.py").is_file():
            parser.error("--gazelle-source must point to a Gaze-LLE checkout.")
        sys.path.insert(0, str(args.gazelle_source.resolve()))
    render(args)
    print(f"Saved {args.output}")


if __name__ == "__main__":
    main()
