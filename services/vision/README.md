# Vision service (Phase 6)

A small FastAPI service with two endpoints for the viewer's spatial-AI features.

| Endpoint | What it does |
|---|---|
| `POST /api/detect` | Zero-shot symbol detection on a Crop & Extract image ("doors", "duplex outlets"). Returns boxes in the crop's pixel space. |
| `POST /api/segment-room` | Click-point room tracing. Returns the room polygon in the crop's pixel space. |
| `GET /health` | Liveness, plus whether a Claude key is configured and which model. |

Both POST endpoints need the same HS256 JWT the collaboration server issues (`Authorization: Bearer …`). They are also rate-limited per user.

## Run

```bash
cd services/vision
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                   # then set ANTHROPIC_API_KEY
uvicorn server:app --port 8008 --env-file .env
```

`npm run vision` from the repo root does the last step. The viewer expects the service at `VITE_VISION_URL` (default `http://localhost:8008`).

| Env var | Default | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Needed for text-query detection. Without it, only *Find similar* (template matching) and room tracing work. |
| `VISION_MODEL` | `claude-sonnet-5` | Any current vision-capable Claude model. `claude-opus-5-5` is the most accurate; `claude-haiku-4-5-20251001` is the cheapest. |
| `JWT_SECRET` | `dev-only-secret-change-me` | **Must match** the collab server's `JWT_SECRET`. |
| `ALLOWED_ORIGINS` | `http://localhost:5173` | Comma-separated CORS origins. |
| `VISION_RATE_PER_MINUTE` | `20` | Requests per user per minute. |
| `ANTHROPIC_BASE_URL` | `https://api.anthropic.com` | For a proxy or gateway. |

## Test

```bash
pip install -r requirements-dev.txt
python -m unittest discover -s tests -t .
```

There are 19 tests. They cover image resizing (checked against the docs' reference numbers), tiling and merging, box sanitising and NMS, the exact Claude request shape (through a mocked transport), error mapping, template matching (including rotated symbols), room tracing through door gaps and around furniture, JWT interop with the Node signer, and the HTTP API.

## Layout

```
server.py            FastAPI app: auth, rate limit, request/response models, endpoints
vision/imaging.py    decode/encode, Claude image-size maths (resized_size, token count), tiling
vision/prompts.py    SYSTEM_PROMPT, user_prompt(), DETECTION_SCHEMA (strict JSON)
vision/providers.py  AnthropicProvider (Messages API + structured outputs), TemplateProvider (OpenCV)
vision/detect.py     tile → detect concurrently → offset → NMS → reading order
vision/boxes.py      Detection, IoU, sanitize(), NMS
vision/segment.py    room tracing: ink mask → close door gaps → flood fill → polygon
vision/auth.py       HS256 JWT verification (stdlib only)
```
