# StoryVerse roleplay fine-tuning

This experiment trains a rank-8 LoRA adapter. The first run uses the 16
examples in `roleplay-train.jsonl`. The second also uses 28 examples in
`roleplay-train-v2-additions.jsonl` about accurate recall, respecting a player's
plan, narration settings, and requests to pause. Both runs evaluate the same
four prompts in `roleplay-eval.jsonl`, which holds out two complete scenes
and their characters.

## Run locally

Use Python 3.12 and an NVIDIA GPU with CUDA and bfloat16 support. From the
repository root in PowerShell, create an isolated environment and install the
CUDA build of PyTorch before the other requirements.

```powershell
py -3.12 -m venv training/.local/venv
$storyVersePython = "training/.local/venv/Scripts/python.exe"
& $storyVersePython -m pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cu128
& $storyVersePython -m pip install -r training/requirements.txt
& $storyVersePython training/train_lora.py --output training/runs/roleplay-v1
& $storyVersePython training/train_lora.py --add-train-data training/roleplay-train-v2-additions.jsonl --output training/runs/roleplay-v2
```

The first run downloads the pinned Qwen2.5-0.5B-Instruct checkpoint. For an
offline run, pass `--model-dir` pointing to a local copy of that snapshot with
its commit hash in `revision.txt`. Choose a new output directory for each run.
The run saves the adapter and tokenizer under `adapter/`, raw base replies
in `baseline.json`, and the paired replies and loss measurements in
`evaluation.json`.

## Evaluate the replies

- **Character voice** checks whether the dialogue sounds like the requested
  character and respects the narration setting.
- **Memory** checks whether the reply uses the relevant scene facts accurately
  and respects earlier requests, agreements, and decisions.
- **Player choice** checks whether the reply leaves the player's actions,
  words, thoughts, and decisions to the player.
- **Reply format** checks whether the generated JSON can be consumed by
  StoryVerse, including the speaker, empty roleplay choices, and null ending.

Second-turn prompts carry the reference first turn from the dataset. This
compares the two models with the same history. Use a separate live rollout to
measure continuity over the model's own generated replies. The held-out
reference loss averages each reply's mean assistant-token loss across the
four examples. Review the generated replies for the behavioral checks above.

## Serve v1 in StoryVerse

From the repository root, run `npm run ai:local`. The launcher uses the
workspace training Python or `STORYVERSE_LOCAL_PYTHON` if supplied. The
worker loads `training/runs/roleplay-v1/adapter` and the cached Qwen snapshot
in `training/.local/qwen2.5-0.5b-instruct` if present. With an empty cache,
it resolves the pinned base checkpoint from Hugging Face. The listener is
loopback-only and uses `STORYVERSE_LOCAL_AI_PORT` (4318 by default).

With the worker and test MongoDB running, exercise the six live combinations
through the authenticated StoryVerse API.

```powershell
$env:STORYVERSE_TEST_MONGO = 'mongodb://127.0.0.1:27017/storyverse_test'
$env:STORYVERSE_TEST_LOCAL_AI = '1'
node --import tsx --test backend/test/local-ai.test.ts
```
