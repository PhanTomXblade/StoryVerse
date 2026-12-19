import argparse
import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import torch
from peft import PeftConfig, PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer, GenerationConfig, LogitsProcessor

from train_lora import MODEL, REVISION, ROOT


WORD_RANGES = {"short": (25, 60), "balanced": (70, 160), "long": (180, 320)}
REPLY_PREFIX = '{"text":"'
TEXT_FIELD = re.compile(r'^\{"text":"((?:[^"\\]|\\.)*)', re.S)
WORDS = re.compile(r"\b[^\W_]+(?:[’'-][^\W_]+)*\b", re.UNICODE)
ATTRIBUTES = {"trust", "friendship", "romance", "respect", "rivalry", "affection"}


class ProseLength(LogitsProcessor):
    def __init__(self, engine, start, limits, narrator):
        self.engine = engine
        self.start = start
        self.minimum, self.maximum = limits
        self.narrator = narrator
        self.closed = False

    def __call__(self, input_ids, scores):
        if self.closed:
            return scores
        prose = self.engine.tokenizer.decode(input_ids[0, self.start:], skip_special_tokens=True)
        if '"' in prose:
            self.closed = True
            return scores
        words = len(WORDS.findall(prose))
        if words >= self.maximum:
            scores.fill_(-torch.inf)
            scores[:, self.engine.quote_id] = 0
        else:
            scores[:, self.engine.slash_ids] = -torch.inf
            if words < self.minimum:
                scores[:, self.engine.early_stop_ids] = -torch.inf
            if not self.narrator:
                scores[:, self.engine.markup_ids] = -torch.inf
        return scores


class LocalModel:
    def __init__(self, model_dir, adapter):
        config = PeftConfig.from_pretrained(adapter, local_files_only=True)
        if config.base_model_name_or_path != MODEL or config.revision != REVISION:
            raise ValueError("The adapter must match the pinned StoryVerse base checkpoint")
        options = {"revision": REVISION}
        model = MODEL
        if model_dir:
            if (model_dir / "revision.txt").read_text(encoding="ascii").strip() != REVISION:
                raise ValueError("The local base checkpoint has the wrong revision")
            model, options = str(model_dir), {"local_files_only": True}
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        dtype = torch.bfloat16 if self.device == "cuda" and torch.cuda.is_bf16_supported() else (
            torch.float16 if self.device == "cuda" else torch.float32
        )
        self.tokenizer = AutoTokenizer.from_pretrained(adapter, local_files_only=True)
        base = AutoModelForCausalLM.from_pretrained(
            model, dtype=dtype, attn_implementation="sdpa", **options,
        ).to(self.device)
        self.model = PeftModel.from_pretrained(base, adapter, local_files_only=True).eval()
        self.generation = GenerationConfig(
            eos_token_id=base.generation_config.eos_token_id, pad_token_id=self.tokenizer.pad_token_id,
            do_sample=False, repetition_penalty=1.16,
        )
        vocab = self.tokenizer.get_vocab()
        def token_ids(character):
            return [index for token, index in vocab.items() if character in token]
        self.quote_id = vocab['"']
        self.early_stop_ids = torch.tensor(
            token_ids('"') + self.generation.eos_token_id, device=self.device,
        )
        self.slash_ids = torch.tensor(token_ids("\\"), device=self.device)
        self.markup_ids = torch.tensor(token_ids("*"), device=self.device)

    def inputs(self, system, user, prefix):
        prompt = self.tokenizer.apply_chat_template(
            [{"role": "system", "content": system}, {"role": "user", "content": user}],
            tokenize=False, add_generation_prompt=True,
        )
        return self.tokenizer(prompt + prefix, return_tensors="pt", add_special_tokens=False)

    @torch.inference_mode()
    def generate(self, inputs, limit, processor=None):
        inputs = inputs.to(self.device)
        new_tokens = self.model.generate(
            **inputs, generation_config=self.generation, max_new_tokens=limit,
            logits_processor=[processor] if processor else None,
        )[0, inputs.input_ids.shape[1]:]
        return self.tokenizer.decode(new_tokens, skip_special_tokens=True)

    def story_choices(self, text, scene, speaker, policy):
        system = (policy + "\nSuggest three different actions the player could take next in this fictional scene. "
                  "Keep each action short and distinct. Preserve player agency. "
                  'Return only a JSON object with a "choices" array of three strings.')
        user = json.dumps({"scene": scene, "excerpt": text[-850:]}, ensure_ascii=False)
        prefix = '{"choices":['
        generated = self.generate(self.inputs(system, user, prefix), 135)
        choices = clean_strings(parse_object(prefix + generated).get("choices"), 3, 400)
        if len(choices) == 3:
            return choices
        return [
            'Look for a useful detail nearby.',
            f'Ask {speaker} for more information.' if speaker else 'Ask what happened here.',
            'Pause and see what happens next.',
        ]

    def turn(self, system, context):
        mode = context["mode"]
        setup = context["setup"]
        ranges = WORD_RANGES[setup["replyLength"]]
        narrator = mode == "story" or setup["narrator"]
        cast = context["story"]["characters"]
        active = setup["activeCharacters"]
        speaker = context.get("speaker") or next(
            (character["name"] for character in cast if not active or character["name"] in active), "",
        )
        if mode == "roleplay" and speaker:
            context["speaker"] = speaker
        system += (" Use curly quotation marks in display text. Finish the display text with a "
                   "complete sentence before returning reply metadata.")
        if not narrator:
            system += " Use spoken dialogue only."
        # Keep the newest turns and current state within a predictable inference budget.
        context["story"] = compact(context["story"])
        for size in range(len(context["recent"]), -1, -1):
            prompt = {**context, "recent": context["recent"][-size:] if size else []}
            user = json.dumps(prompt, ensure_ascii=False, separators=(",", ":"))
            inputs = self.inputs(system, user, REPLY_PREFIX)
            if inputs.input_ids.shape[1] <= 5200:
                break
        else:
            raise ValueError("Scene context exceeds the local model budget")
        processor = ProseLength(self, inputs.input_ids.shape[1], ranges, narrator)
        generated = REPLY_PREFIX + self.generate(inputs, 1000, processor)
        data = parse_object(generated)
        match = TEXT_FIELD.match(generated)
        if not match:
            raise ValueError("Model did not generate display text")
        text = data.get("text")
        if not isinstance(text, str):
            text = match[1]
        text = finish_prose(text, ranges)
        if not text:
            raise ValueError("Model generated empty display text")
        scene = clean_string(data.get("scene"), 200) or context["state"]["scene"] or context["story"]["title"]
        choices = clean_strings(data.get("choices"), 3, 400)
        ending = data.get("ending")
        if not isinstance(ending, str) or ending not in {"good", "bad", "neutral", "secret", "alternative"}:
            ending = None
        if mode == "roleplay" or ending:
            choices = []
        elif len(choices) < 3:
            choices = self.story_choices(text, scene, speaker, system.split("\n", 1)[0])
        names = {character["name"] for character in cast}
        return {
            "text": text, "speaker": speaker if mode == "roleplay" else "",
            "scene": scene, "choices": choices, "ending": ending if mode == "story" else None,
            "event": clean_string(data.get("event"), 500),
            "chapterAdvanced": mode == "story" and data.get("chapterAdvanced") is True,
            "facts": clean_strings(data.get("facts"), 5, 500),
            "deltas": clean_deltas(data.get("deltas"), names),
        }


def compact(data):
    if isinstance(data, str):
        return data[:1000]
    if isinstance(data, list):
        return [compact(value) for value in data]
    if isinstance(data, dict):
        return {key: compact(value) for key, value in data.items() if value}
    return data


def parse_object(raw):
    try:
        result, _ = json.JSONDecoder().raw_decode(raw)
    except ValueError:
        return {}
    return result if isinstance(result, dict) else {}


def clean_string(value, limit):
    return value.strip()[:limit] if isinstance(value, str) else ""


def clean_strings(value, count, limit):
    if not isinstance(value, list):
        return []
    return list(dict.fromkeys(filter(None, (clean_string(item, limit) for item in value))))[:count]


def clean_deltas(value, names):
    if not isinstance(value, list):
        return []
    valid = []
    for item in value:
        if not isinstance(item, dict):
            continue
        name = clean_string(item.get("character"), 100)
        attr = clean_string(item.get("attribute"), 20)
        amount = item.get("amount")
        reason = clean_string(item.get("reason"), 300)
        if name in names and attr in ATTRIBUTES and type(amount) is int and -8 <= amount <= 8 and reason:
            valid.append({"character": name, "attribute": attr, "amount": amount, "reason": reason})
    return valid[:8]


def finish_prose(text, ranges):
    minimum, maximum = ranges
    text = text.strip()
    words = list(WORDS.finditer(text))
    if len(words) > maximum:
        text = text[:words[maximum].start()].rstrip()
    complete = list(re.finditer(r'[.!?][”’*]*(?=\s|$)', text))
    if complete:
        finished = text[:complete[-1].end()]
        if len(WORDS.findall(finished)) >= minimum:
            return finished[:8500]
    return text[:8500]


def main():
    parser = argparse.ArgumentParser(description="Serve the StoryVerse v1 adapter on loopback")
    parser.add_argument("--port", type=int, default=int(os.getenv("STORYVERSE_LOCAL_AI_PORT", "4318")))
    parser.add_argument("--model-dir", type=Path, default=ROOT / ".local/qwen2.5-0.5b-instruct")
    parser.add_argument("--adapter", type=Path, default=ROOT / "runs/roleplay-v1/adapter")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    engine = LocalModel(args.model_dir if args.model_dir.exists() else None, args.adapter)
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/health":
                self.reply(200, {"service": "storyverse-lora-v1", "device": engine.device})
            else:
                self.reply(404, {"error": "Not found"})

        def do_POST(self):
            if self.path != "/turn":
                self.reply(404, {"error": "Not found"})
                return
            size = int(self.headers.get("Content-Length", "0"))
            if self.headers.get_content_type() != "application/json" or not 0 < size <= 2_000_000:
                self.reply(400, {"error": "Invalid request body"})
                return
            if not lock.acquire(blocking=False):
                self.reply(429, {"error": "Local AI is busy"})
                return
            try:
                data = json.loads(self.rfile.read(size))
                result = engine.turn(data["system"], data["context"])
            except (KeyError, TypeError, ValueError) as error:
                self.log_error("Invalid request or generation: %s", type(error).__name__)
                self.reply(422, {"error": "Invalid request or generation"})
            except RuntimeError as error:
                self.log_error("Generation failed: %s", type(error).__name__)
                self.reply(500, {"error": "Generation failed"})
            else:
                self.reply(200, result)
            finally:
                lock.release()

    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        print(f"StoryVerse Local LoRA v1 ready at http://127.0.0.1:{args.port} ({engine.device})", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
