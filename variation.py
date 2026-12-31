"""Start the pixelart-50m flow partway from a saved candidate."""

from localization import MessageError

import base64
from binascii import Error as Base64Error
from io import BytesIO


START_TIME = {'near': 0.6, 'medium': 0.75, 'far': 0.88}


def decode_candidate(encoded):
    from PIL import Image

    invalid = 'error.candidate'
    try:
        raw = base64.b64decode(encoded.encode('ascii'), validate=True)
        with Image.open(BytesIO(raw), formats=['PNG']) as image:
            if image.size != (32, 32):
                raise MessageError('error.variationSize')
            if image.mode != 'RGBA' or image.is_animated:
                raise MessageError(invalid)
            return image.copy()
    except (Base64Error, UnicodeError, OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise MessageError(invalid) from exc


def candidate_pixels(image):
    import numpy as np

    pixels = np.array(image, dtype=np.float32)
    # The model was trained with mid-gray (0 after scaling) under transparent pixels. Measured on its
    # own output; black there turns into specks around the subject.
    pixels[pixels[..., 3] == 0, :3] = 127.5
    return (pixels / 127.5 - 1).transpose(2, 0, 1)


def sample_variation(model, ctx, mask, pooled, null_ctx, null_mask, null_pooled, *,
                     image, t0, steps, cfg, generator, cfg_interval, shift=1.0):
    import torch

    count = ctx.shape[0]
    x0 = torch.from_numpy(candidate_pixels(image)).to(ctx.device)
    noise = torch.randn(count, *x0.shape, device=ctx.device, generator=generator)
    x = (1 - t0) * x0 + t0 * noise
    times = torch.linspace(1.0, 0.0, steps + 1, device=ctx.device)
    if shift != 1.0:
        times = shift * times / (1 + (shift - 1) * times)
    times = (times * t0).tolist()

    def velocity(state, time):
        t = torch.full((count,), time, device=ctx.device)
        if not cfg_interval[0] <= time <= cfg_interval[1]:
            return model(state, t, ctx, mask, pooled)
        inputs = ((state, state), (t, t), (ctx, null_ctx), (mask, null_mask), (pooled, null_pooled))
        conditional, plain = model(*(torch.cat(pair) for pair in inputs)).chunk(2)
        return plain + cfg * (conditional - plain)

    with torch.no_grad():
        for start, end in zip(times, times[1:]):
            delta = end - start
            first = velocity(x, start)
            predicted = x + delta * first
            if end > 0:
                x = x + delta * 0.5 * (first + velocity(predicted, end))
            else:
                x = predicted
    return x.clamp(-1, 1)
